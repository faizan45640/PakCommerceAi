import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "./api-client";
import { buildApprovalListSearchParams, decideApprovalRequest, fetchApprovalRequests } from "./approvals";

vi.mock("./api-client", () => ({ apiFetch: vi.fn() }));

describe("buildApprovalListSearchParams", () => {
  it("always sends the workspace and nothing blank", () => {
    expect(buildApprovalListSearchParams({ workspaceId: "w1", statuses: [] }).toString()).toBe("workspaceId=w1");
  });

  it("joins statuses and passes paging", () => {
    const params = buildApprovalListSearchParams({
      workspaceId: "w1",
      statuses: ["approved", "rejected"],
      limit: 10,
      cursor: "abc",
    });
    expect(params.get("statuses")).toBe("approved,rejected");
    expect(params.get("limit")).toBe("10");
    expect(params.get("cursor")).toBe("abc");
  });
});

describe("fetchApprovalRequests", () => {
  beforeEach(() => vi.mocked(apiFetch).mockReset());

  it("maps the list envelope", async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      data: [{ id: "a1" }],
      meta: { page: 1, pageSize: 25, total: 1 },
      nextCursor: "next",
    });
    const result = await fetchApprovalRequests({ workspaceId: "w1", statuses: ["pending"] });
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/approvals?workspaceId=w1&statuses=pending");
    expect(result).toEqual({ items: [{ id: "a1" }], meta: { page: 1, pageSize: 25, total: 1 }, nextCursor: "next" });
  });

  it("treats a missing cursor as the last page", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: [], meta: { page: 1, pageSize: 25, total: 0 } });
    expect((await fetchApprovalRequests({ workspaceId: "w1" })).nextCursor).toBeNull();
  });
});

describe("decideApprovalRequest", () => {
  beforeEach(() => vi.mocked(apiFetch).mockReset());

  it("posts the decision with a trimmed note and unwraps data", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { request: { id: "a1" }, execution: null } });
    const result = await decideApprovalRequest({
      workspaceId: "w1",
      requestId: "a1",
      decision: "reject",
      note: "  wrong size  ",
    });
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/approvals/a1/decision", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "w1", decision: "reject", note: "wrong size" }),
    });
    expect(result).toEqual({ request: { id: "a1" }, execution: null });
  });

  it("leaves a blank note out", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { request: { id: "a1" }, execution: null } });
    await decideApprovalRequest({ workspaceId: "w1", requestId: "a1", decision: "approve", note: "   " });
    expect(vi.mocked(apiFetch).mock.calls[0]?.[1]).toEqual({
      method: "POST",
      body: JSON.stringify({ workspaceId: "w1", decision: "approve" }),
    });
  });
});
