export type PublicationGate = "awaiting_approval" | "approved" | "rejected";

export function canPublish(gate: PublicationGate): boolean {
  return gate === "approved";
}
