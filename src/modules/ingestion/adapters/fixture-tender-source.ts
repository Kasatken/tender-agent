import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { FetchRequest, SourceBatch, SourceError, TenderSource } from '../application/ports.ts';
import type { Tender } from '../domain/tender.ts';

const parsePosition = (position: string | undefined): number | undefined => {
  if (position === undefined) {
    return 0;
  }
  const value = Number(position);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
};

export class FixtureTenderSource implements TenderSource {
  readonly name: string;
  private readonly tenders: readonly Tender[];

  constructor(name: string, tenders: readonly Tender[]) {
    this.name = name;
    this.tenders = tenders;
  }

  async fetchBatch(request: FetchRequest): Promise<Result<SourceBatch, SourceError>> {
    const start = parsePosition(request.cursor?.position);
    if (start === undefined) {
      return err({ kind: 'source.malformed_response', retryable: false, detail: 'unknown cursor' });
    }
    const ofLaw = this.tenders.filter((tender) => tender.key.law === request.law);
    const end = Math.min(start + request.limit, ofLaw.length);
    return ok({
      tenders: ofLaw.slice(start, end),
      next: { position: String(end) },
      exhausted: end >= ofLaw.length,
    });
  }
}
