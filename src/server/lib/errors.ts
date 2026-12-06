type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 415 | 422 | 429 | 500 | 502 | 503 | 504;

export class ServiceError extends Error {
  constructor(
    public readonly status: ErrorStatus,
    public readonly code: string,
    message: string,
    public readonly upstreamCode?: number,
    public readonly retryAfter?: string,
  ) {
    super(message);
  }
}

export function publicError(error: unknown) {
  const failure = error instanceof ServiceError
    ? error
    : new ServiceError(500, "internal_error", "An unexpected error occurred.");
  return {
    status: failure.status,
    retryAfter: failure.retryAfter,
    body: {
      error: {
        code: failure.code,
        message: failure.message,
        ...(failure.upstreamCode === undefined ? {} : { upstreamCode: failure.upstreamCode }),
      },
    },
  };
}
