# Reporting

Builds per-individual reports from assigned device readings and alert data. Facts and statistics are computed deterministically; the local LLM is optional and receives those facts to produce the prose summary.

## Flow

```text
reports route or scheduled generation
  -> ReportService resolves [start, end) range and language
  -> reportData loads individuals, assigned devices, readings, and alerts
  -> ReportFactsBuilder builds summaries for properties enabled for reporting
  -> LlmEngine optionally generates a summary from the facts
  -> reportData inserts or updates reporting_reports
```

When no readings are available, or text generation is unavailable or fails, a localized fallback summary is stored. If no range is supplied, reports use the previous local calendar day.

## Files

| File | Role |
|------|------|
| `ReportService.js` | Coordinates facts, optional text generation, and report persistence |
| `ReportFactsBuilder.js` | Filters reportable properties and builds statistics, daily summaries, and spikes |
| `reportData.js` | Reads source data and upserts reports |
| `reportTime.js` | Resolves report ranges and formats timestamps |
| `reportLanguage.js` | Normalizes languages and provides fallback text |
| `PromptTooLargeError.js` | Represents a prompt that exceeds the model context |
