import { describe, expect, it } from "vitest";
import { REQUEST_STATUSES } from "./song-request.js";
import type { RequestStatus } from "./song-request.js";
import {
  ACTORS,
  TRANSITION_TABLE,
  IllegalTransitionError,
  allowedActors,
  applyTransition,
  canTransition,
} from "./state-machine.js";
import type { Actor } from "./state-machine.js";

interface Triple {
  from: RequestStatus;
  to: RequestStatus;
  actor: Actor;
}

const LEGAL_TRIPLES: Triple[] = [];
for (const from of REQUEST_STATUSES) {
  for (const to of TRANSITION_TABLE[from] ?? []) {
    for (const actor of allowedActors(from, to)) {
      LEGAL_TRIPLES.push({ from, to, actor });
    }
  }
}

describe("state-machine transition table", () => {
  it("lists exactly the 14 legal pairs", () => {
    const pairs = REQUEST_STATUSES.flatMap((from) =>
      (TRANSITION_TABLE[from] ?? []).map((to) => `${from}->${to}`),
    );
    expect(pairs.sort()).toEqual(
      [
        "Accepted->Cancelled",
        "Accepted->Queued",
        "Pending->Accepted",
        "Pending->Cancelled",
        "Playing->Completed",
        "Playing->Failed",
        "Preparing->Cancelled",
        "Preparing->Failed",
        "Preparing->Ready",
        "Queued->Cancelled",
        "Queued->Preparing",
        "Ready->Cancelled",
        "Ready->Failed",
        "Ready->Playing",
      ].sort(),
    );
  });

  it("terminal states have no outgoing transitions", () => {
    for (const terminal of ["Completed", "Cancelled", "Failed"] as const) {
      expect(TRANSITION_TABLE[terminal]).toEqual([]);
    }
  });

  it("every non-terminal state has at least one outgoing transition", () => {
    for (const from of REQUEST_STATUSES) {
      if (from === "Completed" || from === "Cancelled" || from === "Failed") {
        continue;
      }
      expect((TRANSITION_TABLE[from] ?? []).length).toBeGreaterThan(0);
    }
  });

  it("every legal pair authorizes at least one actor", () => {
    for (const from of REQUEST_STATUSES) {
      for (const to of TRANSITION_TABLE[from] ?? []) {
        expect(allowedActors(from, to).length).toBeGreaterThan(0);
      }
    }
  });

  it("covers all four actors across the table", () => {
    const seen = new Set(LEGAL_TRIPLES.map((t) => t.actor));
    expect(seen).toEqual(new Set(ACTORS));
  });
});

describe("state-machine legal transitions", () => {
  it.each(LEGAL_TRIPLES)(
    "$from -> $to by $actor is allowed",
    ({ from, to, actor }) => {
      expect(canTransition(from, to, actor)).toBe(true);
      expect(() => applyTransition(from, to, actor)).not.toThrow();
      expect(applyTransition(from, to, actor)).toBe(to);
    },
  );
});

describe("state-machine illegal transitions", () => {
  const WRONG_ACTOR: Triple[] = [
    // Guest may only cancel early requests, never drive playback.
    { from: "Ready", to: "Playing", actor: "guest" },
    { from: "Playing", to: "Completed", actor: "guest" },
    // Guest cannot cancel once preparation has started.
    { from: "Preparing", to: "Cancelled", actor: "guest" },
    { from: "Ready", to: "Cancelled", actor: "guest" },
    // Playback/execution targets are host-only.
    { from: "Playing", to: "Completed", actor: "remote" },
    { from: "Playing", to: "Failed", actor: "admin" },
    { from: "Queued", to: "Preparing", actor: "remote" },
    { from: "Preparing", to: "Ready", actor: "admin" },
    // Intake targets are remote/admin-only.
    { from: "Pending", to: "Accepted", actor: "host" },
    { from: "Accepted", to: "Queued", actor: "host" },
    { from: "Pending", to: "Accepted", actor: "guest" },
    // Host cannot cancel; cancellation is a delivery-status decision.
    { from: "Pending", to: "Cancelled", actor: "host" },
    { from: "Ready", to: "Cancelled", actor: "host" },
  ];

  it.each(WRONG_ACTOR)(
    "$from -> $to by $actor is rejected (wrong actor)",
    ({ from, to, actor }) => {
      expect(canTransition(from, to, actor)).toBe(false);
      expect(() => applyTransition(from, to, actor)).toThrow(
        IllegalTransitionError,
      );
      try {
        applyTransition(from, to, actor);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as IllegalTransitionError).reason).toBe(
          "forbidden-actor",
        );
      }
    },
  );

  it("rejects Playing -> Cancelled for every actor (never cut off)", () => {
    for (const actor of ACTORS) {
      expect(canTransition("Playing", "Cancelled", actor)).toBe(false);
      expect(() => applyTransition("Playing", "Cancelled", actor)).toThrow(
        IllegalTransitionError,
      );
    }
  });

  it("rejects every transition out of a terminal state", () => {
    const terminals = ["Completed", "Cancelled", "Failed"] as const;
    for (const from of terminals) {
      for (const to of REQUEST_STATUSES) {
        for (const actor of ACTORS) {
          expect(canTransition(from, to, actor)).toBe(false);
        }
      }
    }
    // Representative sample also asserts the typed throw.
    expect(() =>
      applyTransition("Completed", "Playing", "host"),
    ).toThrow(IllegalTransitionError);
    expect(() =>
      applyTransition("Cancelled", "Pending", "admin"),
    ).toThrow(IllegalTransitionError);
    expect(() => applyTransition("Failed", "Queued", "host")).toThrow(
      IllegalTransitionError,
    );
  });

  it("rejects pairs that skip the table", () => {
    const SKIPS: Array<[RequestStatus, RequestStatus, Actor]> = [
      ["Pending", "Playing", "host"],
      ["Pending", "Completed", "host"],
      ["Pending", "Preparing", "host"],
      ["Accepted", "Ready", "host"],
      ["Accepted", "Playing", "host"],
      ["Queued", "Playing", "host"],
      ["Queued", "Completed", "host"],
      ["Preparing", "Playing", "host"],
      ["Ready", "Completed", "host"],
    ];
    for (const [from, to, actor] of SKIPS) {
      expect(canTransition(from, to, actor)).toBe(false);
      try {
        applyTransition(from, to, actor);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(IllegalTransitionError);
        expect((error as IllegalTransitionError).reason).toBe("illegal-pair");
      }
    }
  });
});
