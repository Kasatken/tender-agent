import type { DatabaseSync } from 'node:sqlite';
import type { Result } from '../../../kernel/result.ts';
import { ok } from '../../../kernel/result.ts';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import { inTransaction } from '../../../platform/sqlite.ts';
import type { SpendLedger, SpendReservation } from '../application/ports.ts';
import type { BudgetExceeded } from '../domain/cost-budget.ts';
import { authorizeSpend } from '../domain/cost-budget.ts';

export const spendSchema: SchemaMigrations = {
  component: 'model_spend',
  steps: [
    `
    CREATE TABLE model_spend (
      id INTEGER PRIMARY KEY,
      reserved_at INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      micros INTEGER NOT NULL,
      is_settled INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX model_spend_reserved_at ON model_spend (reserved_at);
    `,
  ],
};

export type SpendLimit = { readonly limitMicros: number; readonly windowMs: number };

export class SqliteSpendLedger implements SpendLedger {
  private readonly database: DatabaseSync;
  private readonly limit: SpendLimit;
  private readonly now: () => Date;

  constructor(database: DatabaseSync, limit: SpendLimit, now: () => Date) {
    this.database = database;
    this.limit = limit;
    this.now = now;
  }

  private spentSince(moment: number): number {
    const row = this.database
      .prepare('SELECT COALESCE(SUM(micros), 0) AS spent FROM model_spend WHERE reserved_at > ?')
      .get(moment) as { spent: number };
    return row.spent;
  }

  async reserve(
    purpose: string,
    estimateMicros: number,
  ): Promise<Result<SpendReservation, BudgetExceeded>> {
    return inTransaction(this.database, () => {
      const now = this.now().getTime();
      const spentMicros = this.spentSince(now - this.limit.windowMs);
      const authorized = authorizeSpend(
        { limitMicros: this.limit.limitMicros, spentMicros },
        estimateMicros,
      );
      if (!authorized.ok) {
        return authorized;
      }
      const { lastInsertRowid } = this.database
        .prepare(
          `INSERT INTO model_spend (reserved_at, purpose, micros, is_settled)
           VALUES (?, ?, ?, 0)`,
        )
        .run(now, purpose, Math.ceil(estimateMicros));
      return ok({ id: Number(lastInsertRowid) });
    });
  }

  async settle({ id }: SpendReservation, actualMicros: number): Promise<void> {
    this.database
      .prepare('UPDATE model_spend SET micros = ?, is_settled = 1 WHERE id = ?')
      .run(Math.ceil(Math.max(actualMicros, 0)), id);
  }
}
