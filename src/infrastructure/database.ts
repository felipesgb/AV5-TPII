import 'reflect-metadata';
import { DataSource } from 'typeorm';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { entidades } from './entities.ts';

export class Inicial1790000000001 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE profissionais (
        id uuid PRIMARY KEY, nome text NOT NULL, email text NOT NULL UNIQUE,
        papeis text[] NOT NULL, "precoMinimo" integer NOT NULL CHECK ("precoMinimo" > 0),
        "precoMedio" integer NOT NULL, "precoMaximo" integer NOT NULL,
        "disponivelDe" date NOT NULL, "disponivelAte" date NOT NULL,
        localizacao text NOT NULL, remoto boolean NOT NULL, ativo boolean NOT NULL,
        CHECK ("precoMinimo" <= "precoMedio" AND "precoMedio" <= "precoMaximo"),
        CHECK ("disponivelDe" <= "disponivelAte")
      );
      CREATE TABLE competencias (
        "profissionalId" uuid REFERENCES profissionais(id) ON DELETE CASCADE,
        nome text NOT NULL, nivel double precision NOT NULL CHECK (nivel BETWEEN 0 AND 10),
        PRIMARY KEY ("profissionalId", nome)
      );
      CREATE TABLE avaliacoes (
        id uuid PRIMARY KEY, "profissionalId" uuid NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
        "produtorId" uuid NOT NULL, genero text NOT NULL, nota double precision NOT NULL CHECK (nota BETWEEN 0 AND 5),
        comentario text NOT NULL, data date NOT NULL
      );
      CREATE INDEX avaliacoes_profissional ON avaliacoes ("profissionalId");
      CREATE TABLE historicos (
        id uuid PRIMARY KEY, "profissionalId" uuid NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
        "projetoId" uuid NOT NULL, genero text NOT NULL, papel text NOT NULL
      );
      CREATE INDEX historicos_profissional ON historicos ("profissionalId");
      CREATE TABLE projetos (
        id uuid PRIMARY KEY, "produtorId" uuid NOT NULL, genero text NOT NULL,
        duracao integer NOT NULL CHECK (duracao > 0), orcamento integer NOT NULL CHECK (orcamento > 0),
        inicio date NOT NULL, prazo date NOT NULL, captacao text NOT NULL, localizacao text NOT NULL,
        estrategia text NOT NULL, parametros jsonb NOT NULL, CHECK (inicio <= prazo)
      );
      CREATE INDEX projetos_produtor ON projetos ("produtorId");
      CREATE TABLE requisitos (
        "projetoId" uuid REFERENCES projetos(id) ON DELETE CASCADE, papel text NOT NULL,
        peso double precision NOT NULL CHECK (peso > 0), competencias jsonb NOT NULL,
        PRIMARY KEY ("projetoId", papel)
      );
      CREATE TABLE recomendacoes (
        "projetoId" uuid PRIMARY KEY REFERENCES projetos(id) ON DELETE CASCADE,
        versao integer NOT NULL CHECK (versao > 0), excluidos jsonb NOT NULL, avisos text[] NOT NULL
      );
      CREATE TABLE equipes (
        id uuid PRIMARY KEY, "projetoId" uuid NOT NULL UNIQUE REFERENCES recomendacoes("projetoId") ON DELETE CASCADE,
        status text NOT NULL CHECK (status IN ('PARCIAL','SUGERIDA','CONFIRMADA')), "dataFormacao" text
      );
      CREATE TABLE membros (
        "equipeId" uuid REFERENCES equipes(id) ON DELETE CASCADE, papel text NOT NULL,
        "profissionalId" uuid NOT NULL REFERENCES profissionais(id), custo integer NOT NULL CHECK (custo > 0),
        nota double precision NOT NULL, "aceitoProdutor" boolean NOT NULL, "aceitoProfissional" boolean NOT NULL,
        PRIMARY KEY ("equipeId", papel), UNIQUE ("equipeId", "profissionalId")
      );
      CREATE INDEX membros_profissional ON membros ("profissionalId");
      CREATE TABLE convites (
        id uuid PRIMARY KEY, "projetoId" uuid NOT NULL REFERENCES recomendacoes("projetoId") ON DELETE CASCADE,
        "profissionalId" uuid NOT NULL REFERENCES profissionais(id), papel text NOT NULL, versao integer NOT NULL,
        status text NOT NULL CHECK (status IN ('PENDENTE','ACEITO','RECUSADO','CANCELADO'))
      );
      CREATE INDEX convites_projeto ON convites ("projetoId");
      CREATE INDEX convites_profissional ON convites ("profissionalId");
      CREATE TABLE eventos (id uuid PRIMARY KEY, evento jsonb NOT NULL, tentativas integer NOT NULL DEFAULT 0,
        proxima bigint NOT NULL DEFAULT 0, concluido boolean NOT NULL DEFAULT false, erro text);
      CREATE INDEX eventos_pendentes ON eventos (proxima) WHERE NOT concluido;
      CREATE TABLE entregas (evento_id uuid REFERENCES eventos(id), observador text NOT NULL,
        PRIMARY KEY (evento_id, observador));
      CREATE TABLE notificacoes (evento_id uuid REFERENCES eventos(id), destinatario text NOT NULL, canal text NOT NULL,
        mensagem jsonb NOT NULL, PRIMARY KEY (evento_id, destinatario, canal));
      CREATE INDEX notificacoes_destinatario ON notificacoes (destinatario);
      CREATE TABLE auditoria (evento_id uuid PRIMARY KEY REFERENCES eventos(id), ator_id text NOT NULL,
        dados jsonb NOT NULL, criado_em timestamptz NOT NULL DEFAULT now());
      CREATE INDEX auditoria_ator ON auditoria (ator_id);
    `);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'DROP TABLE auditoria, notificacoes, entregas, eventos, convites, membros, equipes, recomendacoes, requisitos, projetos, historicos, avaliacoes, competencias, profissionais',
    );
  }
}
export class Familias1790000000002 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE projetos
      ADD COLUMN tipo text NOT NULL DEFAULT 'padrao',
      ADD COLUMN especificacoes jsonb NOT NULL DEFAULT '{}',
      ADD COLUMN restricoes jsonb NOT NULL DEFAULT '{}'`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE projetos DROP COLUMN restricoes, DROP COLUMN especificacoes, DROP COLUMN tipo');
  }
}
export class Estruturais1790000000003 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE projetos ADD COLUMN "servicoPrincipal" jsonb, ADD COLUMN decoradores jsonb NOT NULL DEFAULT '[]'`);
  }
  async down(q: QueryRunner): Promise<void> { await q.query('ALTER TABLE projetos DROP COLUMN "servicoPrincipal", DROP COLUMN decoradores'); }
}
export function criarBanco(url: string): DataSource {
  return new DataSource({
    type: 'postgres',
    url,
    entities: entidades,
    migrations: [Inicial1790000000001, Familias1790000000002, Estruturais1790000000003],
    synchronize: false,
    extra: { max: 20, connectionTimeoutMillis: 2000, statement_timeout: 1500, query_timeout: 2000 },
    logging: false,
  });
}
