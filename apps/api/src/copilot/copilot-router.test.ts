import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../app.js";
import { copilotRouter, resolveSupersededApprovals } from "./copilot-router.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("copilot routes", () => {
  it("POST /api/v1/copilot/chat rejects a request with no token", async () => {
    const response = await request(createApp())
      .post("/api/v1/copilot/chat")
      .send({
        messages: [{ role: "user", text: "Hello" }],
      });

    // The endpoint exposes tools that will read seller data and mutate
    // inventory, so it must not be reachable by an unauthenticated caller.
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
  });

  it("POST /api/v1/copilot/chat rejects a garbage token", async () => {
    const response = await request(createApp())
      .post("/api/v1/copilot/chat")
      .set("Authorization", "Bearer not-a-real-token")
      .send({
        messages: [{ role: "user", text: "Hello" }],
      });

    expect(response.status).toBe(401);
  });

  it("the bare /copilot mount is protected too", async () => {
    const response = await request(createApp()).post("/copilot/chat").send({
      messages: [{ role: "user", text: "Hello" }],
    });

    expect(response.status).toBe(401);
  });

  it("chat list and chat creation reject a request with no token", async () => {
    const app = createApp();

    const list = await request(app).get("/api/v1/copilot/chats");
    const created = await request(app).post("/api/v1/copilot/chats");

    expect(list.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("chat archive and delete reject a request with no token", async () => {
    const app = createApp();
    const id = "11111111-1111-4111-8111-111111111111";

    const archived = await request(app).post(`/api/v1/copilot/chats/${id}/archive`);
    const restored = await request(app).post(`/api/v1/copilot/chats/${id}/unarchive`);
    const deleted = await request(app).delete(`/api/v1/copilot/chats/${id}`);

    expect(archived.status).toBe(401);
    expect(restored.status).toBe(401);
    expect(deleted.status).toBe(401);
  });

  it("streams the setup message in the UI message format when no provider is configured", async () => {
    vi.stubEnv("AI_PROVIDER", "google");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");

    const app = express();
    app.use(express.json());
    app.use("/api/v1/copilot", copilotRouter);

    const response = await request(app)
      .post("/api/v1/copilot/chat")
      .send({
        id: "11111111-1111-4111-8111-111111111111",
        message: { id: "m1", role: "user", parts: [{ type: "text", text: "Hello" }] },
      });

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.headers["x-vercel-ai-ui-message-stream"]).toBe("v1");
    expect(response.text).toContain('"type":"text-start"');
    expect(response.text).toContain('"type":"text-delta"');
    expect(response.text).toContain('"delta":"**Rafiq"');
  });
});

describe("resolveSupersededApprovals", () => {
  it("converts dangling approval-requested parts to output-error when a new user message arrives", () => {
    const messages = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Change price" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-updateProductPrice",
            toolCallId: "tc1",
            state: "approval-requested",
            input: { variantId: "v1", newPricePkr: 2500 },
            approval: { id: "ap1" },
          },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Actually leave it" }] },
    ] as unknown as Parameters<typeof resolveSupersededApprovals>[0];

    const resolved = resolveSupersededApprovals(messages);
    const part = resolved[1]!.parts[0] as unknown as Record<string, unknown>;
    expect(part.state).toBe("output-error");
    expect(String(part.errorText)).toContain("nothing was saved");
  });

  it("leaves approval-requested parts untouched when the incoming message is an assistant approval response", () => {
    const messages = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-updateProductPrice",
            toolCallId: "tc1",
            state: "approval-requested",
            input: { variantId: "v1", newPricePkr: 2500 },
            approval: { id: "ap1" },
          },
        ],
      },
    ] as unknown as Parameters<typeof resolveSupersededApprovals>[0];

    const resolved = resolveSupersededApprovals(messages);
    const part = resolved[0]!.parts[0] as unknown as Record<string, unknown>;
    expect(part.state).toBe("approval-requested");
  });
});
