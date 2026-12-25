export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.error?.message ?? `Ошибка ${status}`);
    this.status = status;
    this.fields = payload?.error?.fields ?? [];
  }
}

const request = async (path, options = {}) => {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: { accept: 'application/json', ...options.headers },
    });
  } catch {
    throw new ApiError(0, {
      error: { message: 'Нет связи с сервером. Проверьте, что он запущен.' },
    });
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(response.status, payload);
  }
  return payload;
};

const idsPerRequest = 100;

const requestTenders = async (ids) => {
  const portions = [];
  for (let start = 0; start < ids.length; start += idsPerRequest) {
    portions.push(ids.slice(start, start + idsPerRequest).join(','));
  }
  const answers = await Promise.all(
    portions.map((portion) => request(`/api/tenders?${new URLSearchParams({ ids: portion })}`)),
  );
  return answers.flatMap(({ items }) => items);
};

export const api = {
  meta: () => request('/api/meta'),
  overview: (params) => request(`/api/overview?${new URLSearchParams(params)}`),
  tenders: requestTenders,
  tender: (id) => request(`/api/tenders/${encodeURIComponent(id)}`),
  analyze: (id) =>
    request(`/api/tenders/${encodeURIComponent(id)}/analysis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }),
  attachDocument: (id, file) =>
    request(`/api/tenders/${encodeURIComponent(id)}/documents`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    }),
  detachDocument: (id, documentId) =>
    request(`/api/tenders/${encodeURIComponent(id)}/documents/${encodeURIComponent(documentId)}`, {
      method: 'DELETE',
    }),
  calendar: () => request('/api/calendar'),
  profile: () => request('/api/profile'),
  simulateBot: (text) =>
    request('/api/bot/simulate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    }),
  saveProfile: (profile) =>
    request('/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(profile),
    }),
};
