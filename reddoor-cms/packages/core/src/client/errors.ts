// Thrown when no document matches a single-document call. Our own class, not Prismic's: a site
// changes its import, and an instanceof check against @prismicio/client would be false.
export class NotFoundError extends Error {
  constructor() {
    super("No documents were returned");
    this.name = "NotFoundError";
  }
}

// Thrown for an option or argument this client cannot honour.
export class QueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryError";
  }
}
