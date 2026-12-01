import { correctionInput, correctionPrompt, correctionSchema, suggestedWording } from "../server/correction.js";
import { createLiveFallback, generateGemini, isQuotaError } from "../server/gemini.js";
import { generateWithOllama } from "./ollama.js";

export function createCorrectionHandler(env = process.env) {
  const fallback = createLiveFallback(env);
  const fail = (status: number, error: string) => Response.json({error}, {status});
  return async (request: Request) => {
    if (request.method !== "POST") return fail(405, "Use POST.");
    const parsed = correctionInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(400, "Select one passage of up to 2000 characters and at most two neighbors on each side.");
    if (env.MEETING_MOCK === "true") return fail(503, "AI wording checks require a live provider. You can edit the wording yourself.");
    const input = parsed.data;
    try {
      let output;
      if (env.AI_PROVIDER === "ollama") {
        output = await generateWithOllama({input, env, systemInstruction:correctionPrompt, schema:correctionSchema});
      } else if ((env.AI_PROVIDER === "gemini" || (!env.AI_PROVIDER && env.GEMINI_MODEL?.trim())) && env.GEMINI_API_KEY?.trim()) {
        output = (await fallback(model => generateGemini(input, env, model, correctionPrompt, correctionSchema))).text;
        if (output === undefined) return fail(429, "Gemini quota reached. Try again later.");
      } else return fail(503, "Configure a live provider to check wording.");
      return Response.json({suggestion:suggestedWording(input.target, JSON.parse(output))});
    } catch (error) {
      return isQuotaError(error) ? fail(429, "Gemini capacity reached. Retry later.") : fail(502, "Could not check wording. Your transcript is retained.");
    }
  };
}
export default {fetch:createCorrectionHandler()};
