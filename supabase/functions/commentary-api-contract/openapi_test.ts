import { assert, assertEquals, assertExists } from "jsr:@std/assert";

const contract = JSON.parse(
  await Deno.readTextFile(new URL("./openapi.json", import.meta.url)),
);

Deno.test("contract is OpenAPI 3.1 and uses authenticated requests", () => {
  assertEquals(contract.openapi, "3.1.0");
  assertExists(contract.components.securitySchemes.BearerAuth);
  assertEquals(contract.security[0].BearerAuth.length, 0);
});

Deno.test("case intake exposes the seven approved topics and both modes", () => {
  const schema = contract.components.schemas.CaseCreate;
  assertEquals(schema.properties.mode.enum, ["autonomous", "user_directed"]);
  assertEquals(schema.properties.topic.enum.length, 7);
  assertEquals(schema.properties.sourceUrls.maxItems, 20);
  assertEquals(schema.additionalProperties, false);
});

Deno.test("draft versions use optimistic concurrency and immutable history", () => {
  const operation = contract.paths["/cases/{caseId}/drafts"].post;
  assert(operation.parameters.some((p: { name: string; in: string; required: boolean }) =>
    p.name === "If-Match" && p.in === "header" && p.required
  ));
  assert(operation.description.includes("prior approvals invalidated"));
});

Deno.test("approval binds a version to a SHA-256 digest", () => {
  const schema = contract.components.schemas.ApprovalCreate;
  assertEquals(schema.properties.draftHash.pattern, "^[a-f0-9]{64}$");
  assertEquals(schema.required, ["draftVersion", "draftHash"]);
});

Deno.test("publication is explicitly blocked until future integration", () => {
  const operation = contract.paths["/cases/{caseId}/publication-attempts"].post;
  assert(operation.description.includes("Not enabled"));
  assertExists(operation.responses["403"]);
  assertEquals(contract.components.schemas.Case.properties.externalPublicationAllowed.const, false);
});
