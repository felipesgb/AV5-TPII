import { EntitySchema } from 'typeorm';
import type {
  DadosProfissional,
  DadosProjeto,
  Competencia,
  Avaliacao,
  Historico,
  Requisito,
  Recomendacao,
  Equipe,
  MembroEquipe,
  Convite,
} from '../domain/model.ts';

type ProfissionalRegistro = Omit<DadosProfissional, 'competencias' | 'avaliacoes' | 'historico'>;
type ProjetoRegistro = Omit<DadosProjeto, 'requisitos'>;
type RecomendacaoRegistro = Pick<Recomendacao, 'versao' | 'excluidos' | 'avisos'> & {
  projetoId: string;
};
export const ProfissionalSchema = new EntitySchema<ProfissionalRegistro>({
  name: 'Profissional',
  tableName: 'profissionais',
  columns: {
    id: { type: 'uuid', primary: true },
    nome: { type: 'text' },
    email: { type: 'text', unique: true },
    papeis: { type: 'text', array: true },
    precoMinimo: { type: 'integer' },
    precoMedio: { type: 'integer' },
    precoMaximo: { type: 'integer' },
    disponivelDe: { type: 'date' },
    disponivelAte: { type: 'date' },
    localizacao: { type: 'text' },
    remoto: { type: 'boolean' },
    ativo: { type: 'boolean' },
  },
});
export const CompetenciaSchema = new EntitySchema<Competencia & { profissionalId: string }>({
  name: 'Competencia',
  tableName: 'competencias',
  columns: {
    profissionalId: { type: 'uuid', primary: true },
    nome: { type: 'text', primary: true },
    nivel: { type: 'double precision' },
  },
  foreignKeys: [
    {
      target: 'Profissional',
      columnNames: ['profissionalId'],
      referencedColumnNames: ['id'],
      onDelete: 'CASCADE',
    },
  ],
});
export const AvaliacaoSchema = new EntitySchema<Avaliacao & { id: string; profissionalId: string }>(
  {
    name: 'Avaliacao',
    tableName: 'avaliacoes',
    columns: {
      id: { type: 'uuid', primary: true },
      profissionalId: { type: 'uuid' },
      produtorId: { type: 'uuid' },
      genero: { type: 'text' },
      nota: { type: 'double precision' },
      comentario: { type: 'text' },
      data: { type: 'date' },
    },
    foreignKeys: [
      {
        target: 'Profissional',
        columnNames: ['profissionalId'],
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      },
    ],
  },
);
export const HistoricoSchema = new EntitySchema<Historico & { id: string; profissionalId: string }>(
  {
    name: 'Historico',
    tableName: 'historicos',
    columns: {
      id: { type: 'uuid', primary: true },
      profissionalId: { type: 'uuid' },
      projetoId: { type: 'uuid' },
      genero: { type: 'text' },
      papel: { type: 'text' },
    },
    foreignKeys: [
      {
        target: 'Profissional',
        columnNames: ['profissionalId'],
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      },
    ],
  },
);
export const ProjetoSchema = new EntitySchema<ProjetoRegistro>({
  name: 'Projeto',
  tableName: 'projetos',
  columns: {
    id: { type: 'uuid', primary: true },
    produtorId: { type: 'uuid' },
    genero: { type: 'text' },
    duracao: { type: 'integer' },
    orcamento: { type: 'integer' },
    inicio: { type: 'date' },
    prazo: { type: 'date' },
    captacao: { type: 'text' },
    tipo: { type: 'text', default: 'padrao' },
    especificacoes: { type: 'jsonb', default: {} },
    servicoPrincipal: { type: 'jsonb', nullable: true },
    decoradores: { type: 'jsonb', default: [] },
    restricoes: { type: 'jsonb', default: {} },
    localizacao: { type: 'text' },
    estrategia: { type: 'text' },
    parametros: { type: 'jsonb' },
  },
});
export const RequisitoSchema = new EntitySchema<Requisito & { projetoId: string }>({
  name: 'Requisito',
  tableName: 'requisitos',
  columns: {
    projetoId: { type: 'uuid', primary: true },
    papel: { type: 'text', primary: true },
    peso: { type: 'double precision' },
    competencias: { type: 'jsonb' },
  },
  foreignKeys: [
    {
      target: 'Projeto',
      columnNames: ['projetoId'],
      referencedColumnNames: ['id'],
      onDelete: 'CASCADE',
    },
  ],
});
export const RecomendacaoSchema = new EntitySchema<RecomendacaoRegistro>({
  name: 'Recomendacao',
  tableName: 'recomendacoes',
  columns: {
    projetoId: { type: 'uuid', primary: true },
    versao: { type: 'integer' },
    excluidos: { type: 'jsonb' },
    avisos: { type: 'text', array: true },
  },
  foreignKeys: [
    {
      target: 'Projeto',
      columnNames: ['projetoId'],
      referencedColumnNames: ['id'],
      onDelete: 'CASCADE',
    },
  ],
});
export const EquipeSchema = new EntitySchema<Omit<Equipe, 'membros'> & { projetoId: string }>({
  name: 'Equipe',
  tableName: 'equipes',
  columns: {
    id: { type: 'uuid', primary: true },
    projetoId: { type: 'uuid', unique: true },
    status: { type: 'text' },
    dataFormacao: { type: 'text', nullable: true },
  },
  foreignKeys: [
    {
      target: 'Recomendacao',
      columnNames: ['projetoId'],
      referencedColumnNames: ['projetoId'],
      onDelete: 'CASCADE',
    },
  ],
});
export const MembroSchema = new EntitySchema<MembroEquipe & { equipeId: string }>({
  name: 'MembroEquipe',
  tableName: 'membros',
  columns: {
    equipeId: { type: 'uuid', primary: true },
    papel: { type: 'text', primary: true },
    profissionalId: { type: 'uuid' },
    custo: { type: 'integer' },
    nota: { type: 'double precision' },
    aceitoProdutor: { type: 'boolean' },
    aceitoProfissional: { type: 'boolean' },
  },
  foreignKeys: [
    {
      target: 'Equipe',
      columnNames: ['equipeId'],
      referencedColumnNames: ['id'],
      onDelete: 'CASCADE',
    },
    { target: 'Profissional', columnNames: ['profissionalId'], referencedColumnNames: ['id'] },
  ],
});
export const ConviteSchema = new EntitySchema<Convite>({
  name: 'Convite',
  tableName: 'convites',
  columns: {
    id: { type: 'uuid', primary: true },
    projetoId: { type: 'uuid' },
    profissionalId: { type: 'uuid' },
    papel: { type: 'text' },
    versao: { type: 'integer' },
    status: { type: 'text' },
  },
  foreignKeys: [
    {
      target: 'Recomendacao',
      columnNames: ['projetoId'],
      referencedColumnNames: ['projetoId'],
      onDelete: 'CASCADE',
    },
    { target: 'Profissional', columnNames: ['profissionalId'], referencedColumnNames: ['id'] },
  ],
});
export const EventoSchema = new EntitySchema({
  name: 'Evento',
  tableName: 'eventos',
  columns: {
    id: { type: 'uuid', primary: true },
    evento: { type: 'jsonb' },
    tentativas: { type: 'integer', default: 0 },
    proxima: { type: 'bigint', default: 0 },
    concluido: { type: 'boolean', default: false },
    erro: { type: 'text', nullable: true },
  },
});
export const entidades = [
  ProfissionalSchema,
  CompetenciaSchema,
  AvaliacaoSchema,
  HistoricoSchema,
  ProjetoSchema,
  RequisitoSchema,
  RecomendacaoSchema,
  EquipeSchema,
  MembroSchema,
  ConviteSchema,
  EventoSchema,
];
