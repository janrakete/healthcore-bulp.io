/**
 * =============================================================================================
 * LLM Engine - Local language model runtime for reports and the assistant
 * ========================================================================
 * Loads a local language model and uses it to turn supplied report facts into
 * text in the requested supported language, and to generate assistant text.
 *
 * Example: generateReport({ propertyDailySummaries: {}, propertySpikeFindings: [],
 * inactivityFindings: [] }, { language: "en" }) requests an English report
 * based only on the supplied facts.
 */

const appConfig = require("../../../config");
const common    = require("../../../common");

const reportLanguage      = require("../reporting/reportLanguage");
const PromptTooLargeError = require("../reporting/PromptTooLargeError");

const ASSISTANT_DEFAULT_MAX_TOKENS = 512;

class LlmEngine {
    constructor() {
        this.llama              = null;
        this.model              = null;
        this.modelPath          = null;
        this.LlamaChatSession   = null;
    }

    /**
     * Initializes the LLM Engine with the specified model.
     * @param {string} modelPath - Path to the AI model file.
     */
    async initialize(modelPath) {
        if (typeof modelPath !== "string" || modelPath.trim() === "") {
            throw new Error("Model path is required for initialization.");
        }

        const resolvedModelPath = "./libs/llm/models/" + modelPath;

        try {
            const llamaModule   = await import("node-llama-cpp");
            const getLlama      = llamaModule.getLlama;

            this.llama              = await getLlama();
            this.model              = await this.llama.loadModel({ modelPath: resolvedModelPath });
            this.LlamaChatSession   = llamaModule.LlamaChatSession;
            this.modelPath          = resolvedModelPath;
            common.conLog("LLM Engine: Initialized with model: " + resolvedModelPath, "gre");
        }
        catch (error) {
            common.conLog("LLM Engine: Failed to initialize: " + error.message, "red");
            throw error;
        }
    }

    /**
     * Generates a report from deterministic facts.
     * @param {Object} facts
     * @param {Object} [options]
     * @returns {Promise<string>}
     */
    async generateReport(facts, options = {}) {
        if (!this.model) {
            throw new Error("LLM Engine is not initialized. Call initialize() first.");
        }

        if (!this.LlamaChatSession) {
            throw new Error("LLM Engine chat session is not available. Call initialize() first.");
        }

        try {
            const context   = await this.model.createContext();
            const session   = new this.LlamaChatSession({ contextSequence: context.getSequence() });
            const language  = reportLanguage.reportLanguageNormalize(options.language || appConfig.CONF_language);
            const prompt    = this.buildReportPrompt(facts || {}, language);
            const report = await session.prompt(prompt, {
                temperature: appConfig.CONF_llmEngineTemperature,
                maxTokens: appConfig.CONF_llmEngineMaxTokens
            });
            return String(report || "").trim();
        }
        catch (error) {
            common.conLog("Reporting generation failed: " + error.message, "red");
            throw error;
        }
    }

    /**
     * Generates assistant text using the initialized local model.
     * @param {string} prompt
     * @returns {Promise<string>}
     */
    async generateText(prompt) {
        if (!this.model || !this.LlamaChatSession) {
            throw new Error(
                "LLM Engine is not initialized. Enable reporting or assistant and configure a model."
            );
        }

        if (typeof prompt !== "string" || prompt.trim() === "") {
            throw new Error("A non-empty prompt is required.");
        }

        const maxTokens = appConfig.CONF_llmEngineMaxTokens === undefined
            ? ASSISTANT_DEFAULT_MAX_TOKENS
            : appConfig.CONF_llmEngineMaxTokens;
        if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
            throw new Error("CONF_llmEngineMaxTokens must be a positive integer.");
        }

        let context;
        let contextShiftAttempted = false;
        const controller = new AbortController();
        try {
            context = await this.model.createContext();
            const session = new this.LlamaChatSession({
                contextSequence: context.getSequence(),
                contextShift: {
                    strategy: () => {
                        contextShiftAttempted = true;
                        controller.abort();
                        throw new PromptTooLargeError();
                    }
                }
            });
            const history = session.getChatHistory();

            history.push({ type: "user", text: prompt });
            history.push({ type: "model", response: [] });
            
            const contextText = session.chatWrapper.generateContextState({ chatHistory: history }).contextText;
            const promptTokens = contextText.tokenize(this.model.tokenizer).length;
            
            // The runtime requires at least one free context token beyond the prompt and response.
            if (promptTokens + maxTokens + 1 >= context.contextSize) {
                throw new PromptTooLargeError();
            }

            const response = await session.prompt(prompt, {
                temperature: appConfig.CONF_llmEngineTemperature,
                maxTokens,
                signal: controller.signal
            });

            if (contextShiftAttempted) {
                throw new PromptTooLargeError();
            }

            const text = String(response || "").trim();

            if (!text) {
                throw new Error("Assistant model returned an empty response.");
            }

            return text;
        }
        catch (error) {
            if (contextShiftAttempted) {
                error = new PromptTooLargeError();
            }
            common.conLog("Assistant model generation failed: " + error.message, "red");
            throw error;
        }
        finally {
            if (context) {
                await context.dispose();
            }
        }
    }

    /**
    * Builds the prompt for report generation.
     * @param {Object} facts
     * @param {string} language
     * @returns {string}
     */
    buildReportPrompt(facts, language) {
        const promptLanguageName = reportLanguage.reportLanguageNameGet(language);

        return [
            "You are a nursing assistant AI. Create a factual, concise care report for the selected period.",
            "Output language must be: " + promptLanguageName + " (code: " + language + ").",
            "Use only the provided facts. Do not invent values and do not provide diagnoses.",
            "Structure: 1) Brief overview, 2) Observed activity, 3) Notable findings, 4) Suggested observation.",
            "In observed activity, mention only report-relevant properties from propertyDailySummaries or propertySpikeFindings.",
            "Do not summarize total reading counts, room counts, or generic activity totals.",
            "If there is no report-relevant property activity, say so briefly and do not invent patterns.",
            "Do not mention generic phrases like 'all activity happened in the hallway' or similar room-total summaries.",
            "Keep the report concrete and short; avoid filler sentences about normal or unspecified activity.",
            "Use facts.inactivityFindings as the authoritative source for inactivity-related findings.",
            "For every inactivity finding, state the affected device or room, the alert time, and the recommendation when available.",
            "For a device_group finding, name the scopeDevices that were jointly evaluated when this clarifies the finding.",
            "Do not infer inactivity from missing readings when facts.inactivityFindings is empty.",
            "Use facts.propertySpikeFindings as the main source for notable findings.",
            "If propertySpikeFindings has entries, mention each spike with property name and day-over-day comparison.",
            "If propertySpikeFindings is empty, say that no report-relevant property exceeded previous daily maxima.",
            "Do not list generic averages as notable findings unless they indicate a clear anomaly or direct care relevance.",
            "If data is sparse, say this clearly.",
            "Facts (JSON):",
            JSON.stringify(facts)
        ].join("\n");
    }

    /**
     * Returns active model path for metadata storage.
     * @returns {string|null}
     */
    getModelPath() {
        return this.modelPath;
    }
}

module.exports = LlmEngine;
