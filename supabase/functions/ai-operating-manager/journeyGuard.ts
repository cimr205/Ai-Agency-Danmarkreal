/**
 * Sales journey actions are run by the conductor, which rebuilds its own input
 * and checks journey_gate_action. So the owner may only approve or reject them:
 * an edit would be silently ignored and a retry would skip the gate.
 */
export function refusesSalesJourneyOperation(entityType: unknown, operation: string): boolean {
  return entityType === "sales_journey" && operation !== "approve" && operation !== "reject";
}
