import { describe, expect, it } from "vitest";
import { assertTransition } from "./bookings";

describe("system booking transitions", () => {
  it("allows the payment timeout job to cancel an awaiting-payment booking", () => {
    expect(() => assertTransition(
      { status: "awaiting_payment" },
      "cancelled",
      "system",
      "Payment window expired",
    )).not.toThrow();
  });

  it("allows the completion job to complete a completion-pending booking", () => {
    expect(() => assertTransition(
      { status: "completion_pending" },
      "completed",
      "system",
    )).not.toThrow();
  });
});
