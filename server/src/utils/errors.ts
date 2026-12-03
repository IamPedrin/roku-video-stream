export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly headers: Record<string, string>;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.headers = headers;
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, 404, "NOT_FOUND");
  }
}

export class BadRequestError extends AppError {
  constructor(message = "Invalid request") {
    super(message, 400, "BAD_REQUEST");
  }
}

export class RangeNotSatisfiableError extends AppError {
  constructor(totalSize: number) {
    super("Requested byte range is not satisfiable", 416, "RANGE_NOT_SATISFIABLE", {
      "Content-Range": `bytes */${totalSize}`,
    });
  }
}
