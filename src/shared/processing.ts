import { z } from 'zod';

export const processingChoice = z.union([
  z.strictObject({ provider: z.literal('gemini'), cloudConfirmed: z.literal(true) }),
  z.strictObject({
    provider: z.literal('ollama'), model: z.string().trim().min(1).max(200),
    incremental: z.boolean(), serverConfirmed: z.literal(true).optional(),
  }),
]);
export type ProcessingChoice = z.infer<typeof processingChoice>;
export const processingStatus = z.object({
  provider: z.enum(['mock', 'gemini', 'ollama']),
  model: z.string(), incremental: z.boolean(), gemini: z.boolean(),
  ollama: z.enum(['connected', 'offline', 'disabled']),
  models: z.array(z.string()), localEndpoint: z.boolean(),
});
export type ProcessingStatus = z.infer<typeof processingStatus>;
