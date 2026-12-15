import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  acceptedSchema, answerSchema, citationResponseSchema, conversationResponseSchema,
  documentResponseSchema, errorSchema, type Answer,
} from "../shared/api.js";

export class LiveAppHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function liveApp(origin: string) {
  let cookie = "";

  async function request(path: string, method = "GET", body?: BodyInit, expected = 200) {
    const headers = new Headers({ Origin: origin });
    if (cookie) headers.set("Cookie", cookie);
    if (typeof body === "string") headers.set("Content-Type", "application/json");
    const response = await fetch(new URL(path, origin), {
      method, body, headers, redirect: "error", signal: AbortSignal.timeout(100_000),
    });
    if (response.status !== expected) {
      const error = errorSchema.safeParse(await response.json().catch(() => null));
      throw new LiveAppHttpError(response.status,
        `${method} ${path.split("/").slice(0, 3).join("/")} returned ${response.status}${error.success ? ` (${error.data.error.code})` : ""}`);
    }
    return response;
  }

  async function json(path: string, method = "GET", body?: BodyInit, expected = 200): Promise<unknown> {
    return (await request(path, method, body, expected)).json();
  }

  async function signUp(tag: string, name: string) {
    const response = await request("/api/auth/sign-up/email", "POST", JSON.stringify({
      name, email: `${tag}-${randomUUID()}@example.com`, password: randomBytes(24).toString("base64url"),
    }));
    const cookies = response.headers.getSetCookie();
    cookie = cookies.map((value) => value.split(";")[0]).join("; ");
    assert.ok(cookie, "Signup did not return a session cookie");
    if (origin.startsWith("https:")) {
      assert.ok(cookies.some((value) => /;\s*Secure(?:;|$)/i.test(value) && /;\s*HttpOnly(?:;|$)/i.test(value)),
        "HTTPS signup should set a secure, HTTP-only session cookie");
    }
  }

  async function signOut() {
    if (cookie) await request("/api/auth/sign-out", "POST", "{}");
    cookie = "";
  }

  async function upload(filename: string, bytes: Uint8Array<ArrayBuffer>, documentId?: string) {
    const data = new FormData();
    data.append("file", new Blob([bytes], { type: "application/pdf" }), filename);
    const path = documentId ? `/api/documents/${documentId}/replace` : "/api/documents";
    return acceptedSchema.parse(await json(path, "POST", data, 202)).document.id;
  }

  async function waitForReady(id: string, maxWaitSeconds = 150) {
    const deadline = performance.now() + maxWaitSeconds * 1000;
    while (performance.now() < deadline) {
      const { document } = documentResponseSchema.parse(await json(`/api/documents/${id}`));
      if (document.status === "ready") return document;
      assert.notEqual(document.status, "failed", document.job?.errorCode ?? "Ingestion failed");
      await sleep(1_000);
    }
    assert.fail(`Ingestion did not become ready within ${maxWaitSeconds} seconds`);
  }

  async function conversation(...scope: string[]) {
    return conversationResponseSchema.parse(await json("/api/conversations", "POST", JSON.stringify({ scope }), 201)).conversation.id;
  }

  async function ask(id: string, question: string) {
    return answerSchema.parse(await json(`/api/conversations/${id}/messages`, "POST",
      JSON.stringify({ question, clientRequestId: randomUUID() })));
  }

  async function verifyCitations(answer: Answer) {
    for (const source of answer.citations) {
      const { citation } = citationResponseSchema.parse(await json(`/api/citations/${source.id}`));
      assert.deepEqual(citation, source, "Citation differs from the answer response");
    }
  }

  return { request, json, signUp, signOut, upload, waitForReady, conversation, ask, verifyCitations };
}
