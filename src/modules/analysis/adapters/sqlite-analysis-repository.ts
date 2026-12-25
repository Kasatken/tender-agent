import type { DatabaseSync } from 'node:sqlite';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import type {
  AnalysisRepository,
  AnalysisSource,
  AnalyzedContent,
  StoredAnalysis,
} from '../application/ports.ts';
import type { Deadline, VerifiedCitation } from '../domain/analysis.ts';

export const analysisSchema: SchemaMigrations = {
  component: 'analyses',
  steps: [
    `
    CREATE TABLE analyses (
      procurement_id TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      analysis TEXT NOT NULL,
      PRIMARY KEY (procurement_id, content_hash)
    ) STRICT;
    `,
  ],
};

type Json<T> = T extends Date
  ? string
  : T extends readonly (infer Item)[]
    ? readonly Json<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: Json<T[Key]> }
      : T;

const decodeSource = (source: Json<AnalysisSource>): AnalysisSource =>
  source.kind === 'demo' ? source : { ...source, analyzedAt: new Date(source.analyzedAt) };

const decodeDeadline = (
  deadline: Json<Deadline<VerifiedCitation, Date>>,
): Deadline<VerifiedCitation, Date> => ({ ...deadline, at: new Date(deadline.at) });

const decodeAnalysis = (json: string): StoredAnalysis => {
  const { report, malformedMandatory, source } = JSON.parse(json) as Json<StoredAnalysis>;
  return {
    malformedMandatory,
    source: decodeSource(source),
    report: {
      ...report,
      analysis: {
        ...report.analysis,
        deadlines: report.analysis.deadlines.map(decodeDeadline),
        securities: report.analysis.securities.map((security) => ({
          ...security,
          amountKopecks: security.amountKopecks,
          percent: security.percent,
        })),
      },
    },
  };
};

export class SqliteAnalysisRepository implements AnalysisRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  async find({ procurementId, contentHash }: AnalyzedContent): Promise<StoredAnalysis | undefined> {
    const row = this.database
      .prepare('SELECT analysis FROM analyses WHERE procurement_id = ? AND content_hash = ?')
      .get(procurementId, contentHash) as { analysis: string } | undefined;
    return row === undefined ? undefined : decodeAnalysis(row.analysis);
  }

  async save(
    { procurementId, contentHash }: AnalyzedContent,
    analysis: StoredAnalysis,
  ): Promise<void> {
    this.database
      .prepare(
        `INSERT OR REPLACE INTO analyses (procurement_id, content_hash, analysis)
         VALUES (?, ?, ?)`,
      )
      .run(procurementId, contentHash, JSON.stringify(analysis));
  }
}
