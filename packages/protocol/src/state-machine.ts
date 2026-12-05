import type { RequestStatus } from "./song-request.js";

/** Actors that may attempt a request-status transition. */
export type Actor = "remote" | "host" | "guest" | "admin";

export const ACTORS: readonly Actor[] = ["remote", "host", "guest", "admin"];

/**
 * Legal (from -> to) request-status transitions.
 *
 * Normal forward path: Pending -> Accepted -> Queued -> Preparing ->
 * Ready -> Playing -> Completed.
 *
 * Cancelled is reachable from Pending/Accepted/Queued/Preparing/Ready
 * only: an in-progress performance (Playing) must never be abruptly cut
 * off, and terminal states have no outgoing transitions.
 *
 * Failed is reachable from Preparing/Ready/Playing: preparation or
 * playback can fail.
 */
export const TRANSITION_TABLE: Readonly<
  Record<RequestStatus, readonly RequestStatus[]>
> = {
  Pending: ["Accepted", "Cancelled"],
  Accepted: ["Queued", "Cancelled"],
  Queued: ["Preparing", "Cancelled"],
  Preparing: ["Ready", "Cancelled", "Failed"],
  Ready: ["Playing", "Cancelled", "Failed"],
  Playing: ["Completed", "Failed"],
  Completed: [],
  Cancelled: [],
  Failed: [],
};

/**
 * Actor authority for a transition target. The remote server is
 * authoritative for submitted requests and delivery status; the desktop
 * host is authoritative for actual playback and queue execution.
 *
 * - Accepted/Queued: remote or admin only.
 * - Cancelled: remote or admin from anywhere legal; guest only while the
 *   request is still Pending/Accepted/Queued.
 * - Preparing/Ready/Playing/Completed/Failed: host only.
 */
export function allowedActors(
  from: RequestStatus,
  to: RequestStatus,
): readonly Actor[] {
  switch (to) {
    case "Accepted":
    case "Queued":
      return ["remote", "admin"];
    case "Cancelled":
      if (from === "Pending" || from === "Accepted" || from === "Queued") {
        return ["remote", "admin", "guest"];
      }
      return ["remote", "admin"];
    case "Preparing":
    case "Ready":
    case "Playing":
    case "Completed":
    case "Failed":
      return ["host"];
    default:
      return [];
  }
}

/** True when (from, to) is a legal pair AND the actor may make it. */
export function canTransition(
  from: RequestStatus,
  to: RequestStatus,
  actor: Actor,
): boolean {
  const targets = TRANSITION_TABLE[from];
  if (targets === undefined || !targets.includes(to)) {
    return false;
  }
  return allowedActors(from, to).includes(actor);
}

export type IllegalTransitionReason = "illegal-pair" | "forbidden-actor";

export class IllegalTransitionError extends Error {
  readonly from: RequestStatus;
  readonly to: RequestStatus;
  readonly actor: Actor;
  readonly reason: IllegalTransitionReason;

  constructor(
    from: RequestStatus,
    to: RequestStatus,
    actor: Actor,
    reason: IllegalTransitionReason,
  ) {
    super(`Illegal transition ${from} -> ${to} by ${actor}: ${reason}`);
    this.name = "IllegalTransitionError";
    this.from = from;
    this.to = to;
    this.actor = actor;
    this.reason = reason;
  }
}

/** Returns `to` when the transition is legal, otherwise throws. */
export function applyTransition(
  from: RequestStatus,
  to: RequestStatus,
  actor: Actor,
): RequestStatus {
  const targets = TRANSITION_TABLE[from];
  if (targets === undefined || !targets.includes(to)) {
    throw new IllegalTransitionError(from, to, actor, "illegal-pair");
  }
  if (!allowedActors(from, to).includes(actor)) {
    throw new IllegalTransitionError(from, to, actor, "forbidden-actor");
  }
  return to;
}
