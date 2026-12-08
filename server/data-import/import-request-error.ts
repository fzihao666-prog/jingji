export class ImportRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
