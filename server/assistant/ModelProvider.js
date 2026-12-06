/**
 * =============================================================================================
 * Assistant Model Provider
 * ========================
 * Adapts the configured local language model for assistant text generation.
 *
 * Example: generate("Summarize these facts.") forwards the prompt to the
 * LLM engine's initialized local model and returns its response.
 */

class ModelProvider {
  /**
   * @param {Object} llmEngine
   */
  constructor(llmEngine) {
    if (!llmEngine || typeof llmEngine.generateText !== "function") {
      throw new Error("ModelProvider requires an LLM engine with generateText().");
    }

    this.llmEngine = llmEngine;
  }

  /**
   * Generates text using the shared local model.
   * @param {string} prompt
   * @returns {Promise<string>}
   */
  generate(prompt) {
    return this.llmEngine.generateText(prompt);
  }
}

module.exports = ModelProvider;
