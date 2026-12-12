/** The message of a thrown value, which need not be an `Error`. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export default messageOf;
