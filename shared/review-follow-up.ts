// p6.5: what the artisan of a dossier reads about the client's review, hidden or not: its state, his
// contestations and the reason of each decision. GET /api/interventions/[id]/review-follow-up.
import { z } from "zod";

export const reviewFollowUpSchema = z.object({
  /** null = no review. A hidden review keeps its dates but neither its rating nor its text. */
  review: z
    .object({
      id: z.uuid(),
      hidden: z.boolean(),
      created_at: z.string(),
      rating: z.number().nullable(),
      body: z.string().nullable(),
      restored_at: z.string().nullable(),
    })
    .nullable(),
  contestations: z.array(
    z.object({
      id: z.uuid(),
      status: z.enum(["open", "upheld", "dismissed"]),
      reason: z.string(),
      created_at: z.string(),
      decided_at: z.string().nullable(),
      decision_note: z.string().nullable(),
    }),
  ),
});
export type ReviewFollowUp = z.infer<typeof reviewFollowUpSchema>;
