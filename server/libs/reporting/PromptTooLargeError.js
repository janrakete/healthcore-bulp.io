/**
 * Error raised when an assistant prompt cannot fit in the model's context.
 *
 * Example: the reporting engine throws this error when the prompt plus the
 * requested response would exceed the model's available context window.
 */
class PromptTooLargeError extends Error {
  constructor() {
    super("The assistant request exceeds the model context. Please choose a shorter period or question.");
    this.name = "PromptTooLargeError";
  }
}

module.exports = PromptTooLargeError;
