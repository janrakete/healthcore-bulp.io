/**
 * =============================================================================================
 * Routes for the assistant
 * ========================
 */

const appConfig = require("../../config");
const router    = require("express").Router();

const PromptTooLargeError = require("../libs/reporting/PromptTooLargeError");

/**
 * Validates and normalizes one supported agent input.
 * @param {Object} body
 * @param {Object} assistantService
 * @returns {{agentID:string,input:Object,requiredPermissions:string[]}|{error:string}}
 */
function requestNormalize(body, assistantService) {
    const data = {};

    if (!body || typeof body !== "object" || Array.isArray(body)) {
        data.error = "Request body must be an object.";
    }
    else {
        const agent = assistantService.getAgent(body.agentID);
        if (!agent || typeof agent.normalizeInput !== "function") {
            data.error = "agentID must identify an agent available through the API.";
        }
        else if (!body.input || typeof body.input !== "object" || Array.isArray(body.input)) {
            data.error = "input must be an object.";
        }
        else {
            const input = { ...body.input };

            if (input.question !== undefined &&
                (typeof input.question !== "string" || input.question.length > appConfig.CONF_assistantRouteRequestMaxLength)) {
                data.error = "question must be a string of at most " + appConfig.CONF_assistantRouteRequestMaxLength + " characters.";
            }
            else {
                if (input.question !== undefined) {
                    input.question = input.question.trim();
                }

                const requestedLanguage = String(input.language || appConfig.CONF_language).trim().toLowerCase();
                input.language = appConfig.CONF_reportingLanguageSupported.includes(requestedLanguage) ? requestedLanguage : appConfig.CONF_language;

                const normalized = agent.normalizeInput(input);
                if (normalized.error) {
                    Object.assign(data, normalized);
                }
                else {
                    data.agentID             = body.agentID;
                    data.input               = normalized.input;
                    data.requiredPermissions = agent.requiredPermissions;
                }
            }
        }
    }

    return data;
}

/**
 * @swagger
 * /assistant/chat:
 *   post:
 *     summary: Ask a Healthcore assistant agent
 *     description: >-
 *       Runs a registered API agent.
 *     tags:
 *       - Assistant
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [agentID, input]
 *             properties:
 *               agentID:
 *                 type: string
 *                 description: >-
 *                   Registered API-enabled agent ID.
 *               input:
 *                 type: object
 *                 description: >-
 *                   Depends on the agent being called.
 *     responses:
 *       "200":
 *         description: Agent response and source facts. Alert status and resolution reflect the current record.
 *       "400":
 *         description: Invalid request, missing data, or assistant execution failure.
 */
router.post("/chat", async function (request, response) {
    const data = {};

    if (!appConfig.CONF_apiKey) {
        data.status     = "error";
        data.error      = "The assistant requires CONF_apiKey to be configured.";
    }
    else if (appConfig.CONF_assistantEnabled !== true || !global.assistantService) { // Assistant is disabled or not initialized
        data.status     = "error";
        data.error      = "Assistant is not initialized.";
    }
    else {
        try {
            const normalizedRequest = requestNormalize(request.body, global.assistantService);
            if (normalizedRequest.error) {
                data.status     = "error";
                data.error      = normalizedRequest.error;
            }
            else {
                const permissions = normalizedRequest.requiredPermissions.filter((permission) => { // Filter required permissions to those granted by the API key
                    return global.assistantService.apiPermissions.includes(permission);
                });

                const result = await global.assistantService.run(normalizedRequest.agentID, normalizedRequest.input, { permissions });

                if (result.status === "not_found") {
                    data.status     = "error";
                    data.error      = result.message;
                }
                else {
                    data.status     = "ok";
                    data.result     = result;
                }
            }
        }
        catch (error) {
            common.conLog("Assistant: Request failed: " + error.message, "red");

            if (error instanceof PromptTooLargeError) {
                data.status     = "error";
                data.error      = error.message;
            }
            else if (error.message.includes("not initialized")) {
                data.status     = "error";
                data.error      = "Assistant model is unavailable.";
            }
            else {
                data.status     = "error";
                data.error      = "Assistant request failed.";
            }
        }
    }

    return common.sendResponse(response, data, "Server route 'Assistant'", "POST request for assistant chat");
});

module.exports = router;
