import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../app";
import { clearCollections, startTestDatabase, stopTestDatabase } from "./helpers";

describe("API app", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("returns an OK health response", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: true });
    expect(typeof response.body.time).toBe("string");
  });

  it("returns a typed error for an unknown RPC action", async () => {
    const response = await request(app)
      .post("/api/rpc")
      .send({ action: "not-registered", payload: {} });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      ok: false,
      code: "invalid_input",
      message: "Unknown action.",
    });
    expect(response.body.requestId).toBeTruthy();
  });

  it("rejects payload fields not accepted by the snapshot action", async () => {
    const response = await request(app)
      .post("/api/rpc")
      .send({ action: "snapshot", payload: { userId: "another-user" } });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      ok: false,
      code: "invalid_input",
      message: "The action payload is invalid.",
    });
  });
});
