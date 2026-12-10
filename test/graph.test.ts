import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCall, GraphRefused, graphClient } from "../src/graph.ts";

const box = "office@firm.example";

test("the read, draft and marker calls pass on the configured mailbox", () => {
  checkCall("GET", `/users/${box}/mailFolders/inbox/messages`, undefined, box);
  checkCall("GET", `/users/${box}/messages`, undefined, box);
  checkCall("GET", `/users/${box}/messages/AAMkAD-x_y=`, undefined, box);
  checkCall("POST", `/users/${box}/messages/AAMkAD-x_y=/createReply`, {}, box);
  checkCall(
    "PATCH",
    `/users/${box}/messages/AAMkAD-x_y=`,
    { body: {}, categories: [] },
    box,
  );
  checkCall(
    "PATCH",
    `/users/${box}/messages/AAMkAD-x_y=`,
    { singleValueExtendedProperties: [] },
    box,
  );
});

test("send, reply, reply all, forward, move, copy and delete are refused", () => {
  for (const verb of ["send", "reply", "replyAll", "forward", "move", "copy"]) {
    assert.throws(
      () => checkCall("POST", `/users/${box}/messages/AAk=/${verb}`, {}, box),
      GraphRefused,
      verb,
    );
  }
  assert.throws(
    () => checkCall("DELETE", `/users/${box}/messages/AAk=`, undefined, box),
    GraphRefused,
  );
  assert.throws(
    () => checkCall("POST", `/users/${box}/sendMail`, {}, box),
    GraphRefused,
  );
  assert.throws(
    () =>
      checkCall("POST", `/users/${box}/mailFolders/inbox/messages`, {}, box),
    GraphRefused,
  );
});

test("another mailbox is refused", () => {
  assert.throws(
    () =>
      checkCall(
        "GET",
        "/users/someone@else.example/mailFolders/inbox/messages",
        undefined,
        box,
      ),
    GraphRefused,
  );
});

test("a PATCH may not set recipients, folders or anything outside body, categories and the marker", () => {
  assert.throws(
    () =>
      checkCall(
        "PATCH",
        `/users/${box}/messages/AAk=`,
        { toRecipients: [] },
        box,
      ),
    GraphRefused,
  );
  assert.throws(
    () =>
      checkCall(
        "PATCH",
        `/users/${box}/messages/AAk=`,
        { body: {}, parentFolderId: "x" },
        box,
      ),
    GraphRefused,
  );
  assert.throws(
    () => checkCall("PATCH", `/users/${box}/messages/AAk=`, {}, box),
    GraphRefused,
  );
});

test("a refused call never reaches the network", async () => {
  let calls = 0;
  const graph = graphClient({
    tenantId: "t",
    clientId: "c",
    clientSecret: "s",
    mailbox: box,
    fetch: async () => {
      calls += 1;
      return new Response("{}");
    },
  });
  await assert.rejects(
    graph.call({ method: "POST", path: `/users/${box}/messages/AAk=/send` }),
    GraphRefused,
  );
  assert.equal(calls, 0);
});

test("logs in once and reuses the token", async () => {
  const seen: string[] = [];
  const graph = graphClient({
    tenantId: "t",
    clientId: "c",
    clientSecret: "s",
    mailbox: box,
    fetch: async (input) => {
      const url = String(input);
      seen.push(url.includes("login.microsoftonline.com") ? "token" : "graph");
      return url.includes("login.microsoftonline.com")
        ? Response.json({ access_token: "tok", expires_in: 3600 })
        : Response.json({ value: [] });
    },
  });
  await graph.call({ method: "GET", path: `/users/${box}/messages` });
  await graph.call({ method: "GET", path: `/users/${box}/messages` });
  assert.deepEqual(seen, ["token", "graph", "graph"]);
});

test("a file may be attached to a message, but never a link or another email", () => {
  const file = {
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: "bylaws.pdf",
    contentType: "application/pdf",
    contentBytes: "JVBERi0=",
  };
  checkCall("POST", `/users/${box}/messages/AAMk=/attachments`, file, box);
  for (const body of [
    { ...file, "@odata.type": "#microsoft.graph.referenceAttachment" },
    { "@odata.type": "#microsoft.graph.itemAttachment", name: "x" },
    { ...file, isInline: true },
    undefined,
  ]) {
    assert.throws(
      () =>
        checkCall(
          "POST",
          `/users/${box}/messages/AAMk=/attachments`,
          body,
          box,
        ),
      GraphRefused,
    );
  }
  assert.throws(
    () =>
      checkCall(
        "POST",
        "/users/someone@else.example/messages/AAMk=/attachments",
        file,
        box,
      ),
    GraphRefused,
  );
});
