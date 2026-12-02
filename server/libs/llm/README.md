# LLM

Provides the local language-model runtime shared by reporting and the assistant. The model is loaded from this folder's `models/` directory using `node-llama-cpp`; no remote model service is required.

## Flow

```text
server startup
  -> LlmEngine.initialize(CONF_llmEngineModel)
  -> load ./libs/llm/models/<filename>

ReportService -> generateReport(deterministic facts, language) -> report text
AssistantService -> generateText(prompt) -> assistant response
```

`generateReport()` builds a report-specific prompt from supplied facts. `generateText()` validates the prompt and available context before generating; requests that do not fit raise `PromptTooLargeError`. Both methods require the model to be initialized.

## Files

| File | Role |
|------|------|
| `LlmEngine.js` | Loads the local model and generates report or assistant text |
| `models/` | Holds the GGUF model files loaded by the engine |

Set `CONF_llmEngineModel` to the model filename in `models/`.
