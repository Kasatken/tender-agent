import type { BotSettings } from '../../modules/notifications/index.ts';
import { replyTo } from '../../modules/notifications/index.ts';
import { createProfile } from '../../modules/profiles/index.ts';
import type { FieldError } from '../presentation/labels.ts';
import { profileErrorToField } from '../presentation/labels.ts';
import type { AnalysisJobs } from '../analysis-jobs.ts';
import type { DocumentLibrary, Workspace } from '../workspace.ts';
import { calendarDto } from './dto/calendar-dto.ts';
import { isRecord } from './dto/common.ts';
import { overviewDto, parseOverviewQuery } from './dto/overview-dto.ts';
import { parseProfileBody, profileDto, profileOptions } from './dto/profile-dto.ts';
import { analysisJobDto, tenderDetailDto } from './dto/tender-dto.ts';
import type { ApiRequest, ApiResponse } from './router.ts';
import { Router } from './router.ts';

export type AppMeta = {
  readonly demo: boolean;
  readonly botEnabled: boolean;
  readonly verification: { readonly total: number; readonly verified: number };
  readonly model: string | null;
};

export type ApiDeps = {
  readonly workspace: Workspace;
  readonly library: DocumentLibrary;
  readonly analysisJobs: AnalysisJobs | undefined;
  readonly now: () => Date;
  readonly meta: AppMeta;
  readonly publicUrl: string;
};

const simulatorChatId = 0;
const maxSimulatorMessageLength = 500;

const ok = (body: unknown): ApiResponse => ({ status: 200, body });

const problem = (
  status: number,
  code: string,
  message: string,
  fields: readonly FieldError[] = [],
): ApiResponse => ({ status, body: { error: { code, message, fields } } });

const invalidProfile = (fields: readonly FieldError[]): ApiResponse =>
  problem(422, 'profile.invalid', 'Проверьте выделенные поля', fields);

const domainErrorsOf = (body: ReturnType<typeof parseProfileBody>['value']): FieldError[] => {
  const validation = createProfile({ ...body, tenantId: 'validation' });
  return validation.ok ? [] : validation.error.map(profileErrorToField);
};

const createHandlers = (deps: ApiDeps) => {
  const { workspace, library, analysisJobs, now } = deps;

  const simulatorSettings: BotSettings = {
    allowedChatIds: new Set([simulatorChatId]),
    webUrl: deps.publicUrl,
    deadlineListSize: 10,
  };

  return {
    overview: async ({ query }: ApiRequest) =>
      ok(overviewDto(await workspace.entries(), parseOverviewQuery(query), now())),

    tender: async ({ params }: ApiRequest) => {
      const entry = await workspace.entry(params['id'] ?? '');
      if (entry === undefined) {
        return problem(404, 'tender.not_found', 'Закупка не найдена');
      }
      return ok(tenderDetailDto(entry, library, analysisJobs, now()));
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
        return problem(404, 'tender.not_found', 'Закупка не найдена');
      }
      if (entry.verdict.kind === 'ineligible') {
        return problem(409, 'analysis.ineligible', 'Компания не может участвовать в этой закупке');
      }
      const started = analysisJobs.start(entry);
      return {
        status: started.kind === 'started' ? 202 : 200,
        body: { started: started.kind, job: analysisJobDto(entry, analysisJobs) },
      };
    },

    calendar: async () => ok(calendarDto(await workspace.entries(), now())),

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
    .on('GET', '/api/health', async () => ok({ status: 'ok' }))
    .on('GET', '/api/meta', async () => ok(deps.meta))
    .on('GET', '/api/overview', handlers.overview)
    .on('GET', '/api/tenders/:id', handlers.tender)
    .on('POST', '/api/tenders/:id/analysis', handlers.analyze)
    .on('GET', '/api/calendar', handlers.calendar)
    .on('GET', '/api/profile', handlers.readProfile)
    .on('PUT', '/api/profile', handlers.saveProfile)
    .on('POST', '/api/bot/simulate', handlers.simulateBot);
};
