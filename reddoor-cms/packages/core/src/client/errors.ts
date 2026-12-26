// Thrown when no document matches a single-document call. Our own class, not Prismic's: a site
// changes its import, and an instanceof check against @prismicio/client would be false.
export class NotFoundError extends Error {
  constructor() {
    super("No documents were returned");
    this.name = "NotFoundError";
  }
}

// Thrown for a published revision, or a draft in a preview, whose JSON cannot be read, so that a page the site has is not
// taken for a missing one. A caller tells it by its code.
export class StoredDataError extends Error {
  readonly code = "INVALID_STORED_JSON";
  constructor(id: string, column: "data" | "tags", from: "published" | "draft" = "published") {
    super(`The ${from} ${column} of document "${id}" cannot be read as UTF-8 JSON.`);
    this.name = "StoredDataError";
  }
}

// Thrown for an option or argument this client cannot honour.
export class QueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryError";
  }
}
