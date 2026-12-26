/** An approval keeps the stored status « pending » when its quote is refused, replaced, withdrawn or
 *  its dossier cancelled. It waits for a decision only while the quote is sent on a quoted dossier
 *  (the same rule as the decision function of the database). */
export const approvalClosed = (status: string, quoteStatus: string, interventionStatus: string) =>
  status === "pending" && (quoteStatus !== "sent" || interventionStatus !== "quoted");
