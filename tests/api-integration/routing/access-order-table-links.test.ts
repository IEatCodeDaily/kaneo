import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { dataTableRelationTable } from "../../../apps/api/src/database/schema";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { addMember, jsonInit } from "./support";

/**
 * K1: access order on the four data-table link routes.
 *
 * Order pinned: authentication -> tables-enabled guard -> table privilege
 * (view/edit) -> payload validation -> persistence. A request that breaks two
 * checks at once shows which one answers; every refusal is paired with the
 * same request succeeding and its rows in the database.
 */

type Json = Record<string, unknown>;

describe("access order: data-table link routes (K1)", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let app: ReturnType<typeof createApp>["app"];
  let orgId: string;
  let root: string;

  const post = async (path: string, body: unknown) => {
    const response = await app.request(path, jsonInit("POST", body));
    expect(
      response.status,
      `POST ${path}: ${await response.clone().text()}`,
    ).toBe(200);
    return (await response.json()) as Json & { id: string };
  };

  const buildTables = async () => {
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: true })
      .where(eq(schema.organizationTable.id, orgId));
    const source = await post(root, { name: "Source" });
    const target = await post(root, { name: "Target" });
    const sourceName = await post(`${root}/${source.id}/fields`, {
      name: "Name",
      type: "text",
    });
    const targetName = await post(`${root}/${target.id}/fields`, {
      name: "Name",
      type: "text",
    });
    const link = await post(`${root}/${source.id}/fields`, {
      name: "Target link",
      type: "link",
      options: { targetTableId: target.id, cardinality: "many-to-many" },
    });
    const rowA = await post(`${root}/${source.id}/rows`, {
      values: { [sourceName.id]: "A" },
    });
    const rowB = await post(`${root}/${target.id}/rows`, {
      values: { [targetName.id]: "B" },
    });
    const [relation] = await db
      .select()
      .from(dataTableRelationTable)
      .where(eq(dataTableRelationTable.sourceFieldId, link.id));
    const links = `${root}/${source.id}/rows/${rowA.id}/links/${link.id}`;
    return {
      source,
      target,
      sourceName,
      targetName,
      link,
      rowA,
      rowB,
      relation,
      linkOptions: `${root}/${source.id}/fields/${link.id}/link-options`,
      links,
      newRow: `${links}/new-row`,
    };
  };

  const junctionRows = async (relationId: string) => {
    const result = await db.execute(
      sql`SELECT source_row_id, target_row_id FROM ${sql.raw(
        `kaneo_tables."l_${relationId}"`,
      )} ORDER BY source_row_id, target_row_id`,
    );
    return result.rows as { source_row_id: string; target_row_id: string }[];
  };

  const physicalRowValues = async (tableId: string, columnId: string) => {
    const result = await db.execute(
      sql`SELECT ${sql.raw(`"c_${columnId}"`)} AS value FROM ${sql.raw(
        `kaneo_tables."t_${tableId}"`,
      )} ORDER BY position`,
    );
    return result.rows.map((row) => row.value as string);
  };

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    orgId = owner.organization.id;
    root = `/api/data-table/organization/${orgId}`;
    mockAuthenticatedSession(owner.user);
    app = createApp().app;
  });

  it("anonymous callers get 401 before the tables guard and before validation", async () => {
    const fixture = await buildTables();
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: false })
      .where(eq(schema.organizationTable.id, orgId));
    mockAnonymousSession();
    const calls: Array<[string, RequestInit | undefined]> = [
      [`${fixture.linkOptions}?q=${"x".repeat(201)}`, undefined],
      [`${fixture.links}?cursor=abc`, undefined],
      [fixture.links, jsonInit("POST", { add: "not-an-array" })],
      [fixture.newRow, jsonInit("POST", {})],
    ];
    for (const [path, init] of calls) {
      const response = await app.request(path, init);
      expect(response.status, `${path}`).toBe(401);
      expect(await response.text()).toBe("Unauthorized");
    }
  });

  it("tables disabled answers the feature 404 whatever the payload", async () => {
    const fixture = await buildTables();
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: false })
      .where(eq(schema.organizationTable.id, orgId));
    mockAuthenticatedSession(owner.user);
    const calls: Array<[string, RequestInit | undefined]> = [
      [`${fixture.linkOptions}?q=${"x".repeat(201)}`, undefined],
      [`${fixture.links}?cursor=abc`, undefined],
      [fixture.links, jsonInit("POST", { add: "not-an-array" })],
      [fixture.newRow, jsonInit("POST", {})],
    ];
    for (const [path, init] of calls) {
      const response = await app.request(path, init);
      expect(response.status, `${path}`).toBe(404);
      expect(await response.text()).toBe("Tables feature is not enabled");
    }
    // Same routes, valid payloads, still disabled: same feature 404.
    const valid = await app.request(fixture.linkOptions);
    expect(valid.status).toBe(404);
    expect(await valid.text()).toBe("Tables feature is not enabled");
  });

  it("a member without table privilege gets 404, not 400, on an invalid payload", async () => {
    const fixture = await buildTables();
    await db
      .update(schema.organizationTable)
      .set({ defaultResourcePrivilege: "none" })
      .where(eq(schema.organizationTable.id, orgId));
    const member = await addMember(orgId, "member");
    mockAuthenticatedSession(member.user);
    const invalid: Array<[string, RequestInit | undefined]> = [
      [`${fixture.linkOptions}?q=${"x".repeat(201)}`, undefined],
      [`${fixture.links}?cursor=abc`, undefined],
      [fixture.links, jsonInit("POST", { add: "not-an-array" })],
      [fixture.newRow, jsonInit("POST", {})],
    ];
    for (const [path, init] of invalid) {
      const response = await app.request(path, init);
      expect(response.status, `${path}`).toBe(404);
      expect(await response.text()).toBe("Data table not found");
    }
    // The member's valid read is refused for the same reason, so the 404 is
    // privilege, not routing.
    const read = await app.request(fixture.links);
    expect(read.status).toBe(404);
    expect(await read.text()).toBe("Data table not found");
    expect(await junctionRows(fixture.relation!.id)).toHaveLength(0);
  });

  it("with privilege the same payloads get 400 and a valid call persists the link rows", async () => {
    const fixture = await buildTables();
    mockAuthenticatedSession(owner.user);
    const invalid: Array<[string, RequestInit | undefined]> = [
      [`${fixture.linkOptions}?q=${"x".repeat(201)}`, undefined],
      [`${fixture.links}?cursor=abc`, undefined],
      [fixture.links, jsonInit("POST", { add: "not-an-array" })],
      [fixture.newRow, jsonInit("POST", {})],
    ];
    for (const [path, init] of invalid) {
      const response = await app.request(path, init);
      expect(response.status, `${path}`).toBe(400);
      expect(response.headers.get("content-type")).toContain(
        "application/json",
      );
    }
    expect(await junctionRows(fixture.relation!.id)).toHaveLength(0);

    const options = await app.request(fixture.linkOptions);
    expect(options.status).toBe(200);
    const optionsBody = (await options.json()) as {
      records: Array<{ id: string }>;
    };
    expect(optionsBody.records.map((record) => record.id)).toEqual([
      fixture.rowB.id,
    ]);

    const linked = await app.request(
      fixture.links,
      jsonInit("POST", { add: [fixture.rowB.id] }),
    );
    expect(linked.status).toBe(200);
    expect(await junctionRows(fixture.relation!.id)).toEqual([
      { source_row_id: fixture.rowA.id, target_row_id: fixture.rowB.id },
    ]);

    const created = await app.request(
      fixture.newRow,
      jsonInit("POST", { values: { [fixture.targetName.id]: "C" } }),
    );
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as { id: string };
    expect(
      await physicalRowValues(fixture.target.id, fixture.targetName.id),
    ).toEqual(["B", "C"]);
    const rows = await junctionRows(fixture.relation!.id);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      source_row_id: fixture.rowA.id,
      target_row_id: createdBody.id,
    });
  });
});
