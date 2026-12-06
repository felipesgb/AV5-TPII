import { PAPEIS } from '../domain/model.ts';
const texto = { type: 'string', minLength: 1, maxLength: 200 };
export const uuid = { type: 'string', format: 'uuid' };
const data = { type: 'string', format: 'date' };
const dinheiro = { type: 'integer', minimum: 1, maximum: 2_000_000_000 };
export const papel = { type: 'string', enum: PAPEIS };
export const algoritmo = { type: 'string', enum: ['cosseno', 'colaborativa', 'orcamento'] };
export const parametros = {
  type: 'object',
  additionalProperties: false,
  required: ['tecnico', 'historico'],
  properties: {
    tecnico: { type: 'number', minimum: 0, maximum: 100 },
    historico: { type: 'number', minimum: 0, maximum: 100 },
  },
};
const vetor = {
  type: 'object',
  minProperties: 1,
  maxProperties: 50,
  propertyNames: { pattern: '^[a-zA-Z0-9_]{1,50}$' },
  additionalProperties: { type: 'number', minimum: 0, maximum: 10 },
};
export const projeto = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'produtorId',
    'genero',
    'duracao',
    'orcamento',
    'inicio',
    'prazo',
    'captacao',
    'localizacao',
    'estrategia',
    'parametros',
  ],
  properties: {
    id: uuid,
    servicoPrincipal: { $ref: 'Servico#' },
    decoradores: { type: 'array', maxItems: 3, uniqueItems: true, items: { type: 'string', enum: ['cache', 'auditoria', 'compressao'] } },
    tipo: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,49}$' },
    especificacoes: {
      type: 'object', additionalProperties: false,
      properties: {
        tema: texto,
        entrevistados: { type: 'array', maxItems: 100, items: texto },
        tecnica: { type: 'string', enum: ['2D', '3D'] },
        software: { type: 'string', pattern: '^[a-zA-Z0-9_]{1,50}$' },
        framesPorSegundo: { type: 'integer', minimum: 1, maximum: 120 },
        segundosRenderPorFrame: { type: 'number', exclusiveMinimum: 0, maximum: 86400 },
        marca: texto, publicoAlvo: texto,
        duracaoMaxima: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
      },
    },
    restricoes: {
      type: 'object', additionalProperties: false,
      properties: { competenciasObrigatorias: vetor },
    },
    produtorId: uuid,
    genero: texto,
    duracao: { type: 'integer', minimum: 1, maximum: 10000 },
    orcamento: dinheiro,
    inicio: data,
    prazo: data,
    captacao: { type: 'string', enum: ['documentario', 'ficcao', 'animacao'] },
    localizacao: texto,
    estrategia: algoritmo,
    parametros,
    requisitos: {
      type: 'array',
      minItems: 1,
      maxItems: PAPEIS.length,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['papel', 'peso', 'competencias'],
        properties: {
          papel,
          peso: { type: 'number', exclusiveMinimum: 0, maximum: 100 },
          competencias: vetor,
        },
      },
    },
  },
};
export const versao = { type: 'integer', minimum: 1 };
export function objeto(
  properties: Record<string, unknown>,
  required = Object.keys(properties),
): object {
  return { type: 'object', additionalProperties: false, properties, required };
}

export const servico = {
  $id: 'Servico',
  oneOf: [
    { type: 'object', additionalProperties: false, required: ['tipo', 'nome', 'custo', 'prazo', 'requisito'], properties: {
      tipo: { const: 'atomico' }, nome: texto, custo: { type: 'integer', minimum: 0, maximum: 2000000000 },
      prazo: { type: 'integer', minimum: 1, maximum: 36500 }, requisito: projeto.properties.requisitos.items,
    } },
    { type: 'object', additionalProperties: false, required: ['tipo', 'nome', 'servicos'], properties: {
      tipo: { const: 'pacote' }, nome: texto,
      servicos: { type: 'array', minItems: 1, maxItems: 100, items: { $ref: 'Servico#' } },
    } },
  ],
};
