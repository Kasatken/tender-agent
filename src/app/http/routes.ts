import type { BotSettings } from '../../modules/notifications/index.ts';
import { defaultListSizes, replyTo } from '../../modules/notifications/index.ts';
import { createProfile } from '../../modules/profiles/index.ts';
import type { AnalysisJobs } from '../analysis-jobs.ts';
import type { Attachments } from '../attachments.ts';
import type { DocumentLibrary } from '../document-library.ts';
import type { FieldError } from '../presentation/labels.ts';
import { attachmentFailureMessage, profileErrorToField } from '../presentation/labels.ts';
import type { TenderHistory } from '../tender-history.ts';
import type { TenderUpdates } from '../tender-updates.ts';
import type { Workspace } from '../workspace.ts';
import { calendarDto } from './dto/calendar-dto.ts';
import { isRecord } from './dto/common.ts';
import { overviewDto, parseOverviewQuery } from './dto/overview-dto.ts';
import { parseProfileBody, profileDto, profileOptions } from './dto/profile-dto.ts';
import { analysisJobDto, tenderDetailDto, tenderSummaryDto } from './dto/tender-dto.ts';
import type { ApiRequest, ApiResponse } from './router.ts';
import { Router } from './router.ts';

export type AppMeta = {
  readonly demo: boolean;
  readonly botEnabled: boolean;
  readonly model: string | null;
  readonly maxFileBytes: number;
};

export type ApiDeps = {
  readonly workspace: Workspace;
  readonly library: DocumentLibrary;
  readonly attachments: Attachments;
  readonly history: TenderHistory;
  readonly analysisJobs: AnalysisJobs | undefined;
  readonly updates: TenderUpdates;
  readonly now: () => Date;
  readonly meta: AppMeta;
  readonly publicUrl: string;
};

const simulatorChatId = 0;
const maxSimulatorMessageLength = 500;
const maxRequestedTenders = 200;

const ok = (body: unknown): ApiResponse => ({ status: 200, body });

const problem = (
  status: number,
  code: string,
  message: string,
  fields: readonly FieldError[] = [],
): ApiResponse => ({ status, body: { error: { code, message, fields } } });

const tenderNotFound = problem(404, 'tender.not_found', 'Закупка не найдена');

const invalidProfile = (fields: readonly FieldError[]): ApiResponse =>
  problem(422, 'profile.invalid', 'Проверьте выделенные поля', fields);

const domainErrorsOf = (body: ReturnType<typeof parseProfileBody>['value']): FieldError[] => {
  const validation = createProfile({ ...body, tenantId: 'validation' });
  return validation.ok ? [] : validation.error.map(profileErrorToField);
};

const createHandlers = (deps: ApiDeps) => {
  const { workspace, library, attachments, history, analysisJobs, updates, now } = deps;

  const simulatorSettings: BotSettings = {
    ...defaultListSizes,
    allowedChatIds: new Set([simulatorChatId]),
    webUrl: deps.publicUrl,
  };

  return {
    health: async () => {
      const { lastSuccessAt, lastFailure } = updates.status();
      return ok({
        status: 'ok',
        tenders: {
          updatedAt: lastSuccessAt?.toISOString() ?? null,
          failure:
            lastFailure === undefined
              ? null
              : { at: lastFailure.at.toISOString(), kind: lastFailure.kind },
        },
      });
    },

    overview: async ({ query }: ApiRequest) => {
      const feed = await workspace.feed();
      const moment = now();
      const page = feed.page(parseOverviewQuery(query), moment);
      return ok(overviewDto(page, feed.stats(moment), moment));
    },

    tenders: async ({ query }: ApiRequest) => {
      const ids = new Set((query.get('ids') ?? '').split(',').filter((id) => id !== ''));
      if (ids.size > maxRequestedTenders) {
        return problem(
          400,
          'tenders.too_many',
          `Не больше ${maxRequestedTenders} закупок за один запрос`,
        );
      }
      const feed = await workspace.feed();
      const moment = now();
      const entries = [...ids].map((id) => feed.find(id)).filter((entry) => entry !== undefined);
      return ok({ items: entries.map((entry) => tenderSummaryDto(entry, moment)) });
    },

    tender: async ({ params }: ApiRequest) => {
      const id = params['id'] ?? '';
      const job = analysisJobs?.status(id);
      const entry = await workspace.entry(id);
      if (entry === undefined) {
        return tenderNotFound;
      }
      const [documents, revisions] = await Promise.all([
        library.documents(entry.tender),
        history.revisionsOf(entry),
      ]);
      const analysisJob = analysisJobDto(entry, analysisJobs?.modelName, job);
      return ok({ ...tenderDetailDto(entry, documents, revisions, now()), analysisJob });
    },

    attachDocument: async ({ params, file }: ApiRequest) => {
      const entry = await workspace.entry(params['id'] ?? '');
      if (entry === undefined) {
        return tenderNotFound;
      }
      if (file === undefined || file.bytes.length === 0) {
        return problem(400, 'document.empty', 'Файл пустой');
      }
      const added = await attachments.add(entry.tender, file.name, file.bytes);
      return added.ok
        ? { status: 201, body: added.value }
        : problem(422, added.error.kind, attachmentFailureMessage(added.error));
    },

    detachDocument: async ({ params }: ApiRequest) => {
      const entry = await workspace.entry(params['id'] ?? '');
      if (entry === undefined) {
        return tenderNotFound;
      }
      const isRemoved = await attachments.remove(entry.tender, params['documentId'] ?? '');
      return isRemoved
        ? ok({ removed: true })
        : problem(404, 'document.not_found', 'Документ не найден');
    },

    analyze: async ({ params }: ApiRequest) => {
      if (analysisJobs === undefined) {
        return problem(
          409,
          'analysis.disabled',
          'Модель не подключена: задайте OPENROUTER_API_KEY и OPENROUTER_MODEL',
        );
      }
      const entry = await workspace.entry(params['id'] ?? '');
      if (entry === undefined) {
        return tenderNotFound;
      }
      if (entry.verdict.kind === 'ineligible') {
        return problem(409, 'analysis.ineligible', 'Компания не может участвовать в этой закупке');
      }
      const started = await analysisJobs.start(entry);
      const job = analysisJobs.status(entry.id);
      return {
        status: started.kind === 'started' ? 202 : 200,
        body: { started: started.kind, job: analysisJobDto(entry, analysisJobs.modelName, job) },
      };
    },

    calendar: async () => ok(calendarDto((await workspace.feed()).relevant, now())),

    readProfile: async () =>
      ok({ profile: profileDto(await workspace.profile()), options: profileOptions }),

    saveProfile: async ({ body }: ApiRequest) => {
      const parsed = parseProfileBody(body);
      if (parsed.errors.length > 0) {
        return invalidProfile([...parsed.errors, ...domainErrorsOf(parsed.value)]);
      }
      const saved = await workspace.saveProfile(parsed.value);
      if (!saved.ok) {
        return invalidProfile(saved.error.map(profileErrorToField));
      }
      return ok({ profile: profileDto(saved.value), options: profileOptions });
    },

    simulateBot: async ({ body }: ApiRequest) => {
      const text = isRecord(body) ? body['text'] : undefined;
      if (typeof text !== 'string' || text.length > maxSimulatorMessageLength) {
        return problem(400, 'bot.invalid_message', 'Ожидается текст сообщения до 500 символов');
      }
      const message = { updateId: 0, chatId: simulatorChatId, text };
      const replies = await replyTo(message, workspace, simulatorSettings, now());
      return ok({ replies });
    },
  };
};

export const createApiRouter = (deps: ApiDeps): Router => {
  const handlers = createHandlers(deps);
  return new Router()
    .on('GET', '/api/health', handlers.health)
    .on('GET', '/api/meta', async () => ok(deps.meta))
    .on('GET', '/api/overview', handlers.overview)
    .on('GET', '/api/tenders', handlers.tenders)
    .on('GET', '/api/tenders/:id', handlers.tender)
    .on('POST', '/api/tenders/:id/analysis', handlers.analyze)
    .on('POST', '/api/tenders/:id/documents', handlers.attachDocument, 'file')
    .on('DELETE', '/api/tenders/:id/documents/:documentId', handlers.detachDocument)
    .on('GET', '/api/calendar', handlers.calendar)
    .on('GET', '/api/profile', handlers.readProfile)
    .on('PUT', '/api/profile', handlers.saveProfile)
    .on('POST', '/api/bot/simulate', handlers.simulateBot);
};
