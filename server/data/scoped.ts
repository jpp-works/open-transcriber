import type { Prisma, PrismaClient } from "@/generated/prisma/client";

// Second layer of company isolation (the first is the composite keys in the database). A "scoped"
// client adds the session's companyId to every operation on client tables and rejects the rest. The
// companyId never comes from the client. Known limit: nested writes (create/connect inside another
// operation) do not go through here; in those cases the (companyId, id) keys refuse to mix
// companies.

/** Client tables: they all have companyId. */
const TENANT_MODELS = new Set<Prisma.ModelName>([
  "Member",
  "Project",
  "ProjectManager",
  "ProjectMember",
  "Notification",
  "AuditLog",
  "Meeting",
  "MeetingBot",
  "MeetingParticipant",
  "ParticipantAlias",
  "TranscriptSegment",
  "SummaryVersion",
  "Decision",
  "Task",
  "MeetingShare",
  "EmailShare",
  "CompanySettings",
  "CalendarConnection",
  "CalendarEvent",
  "PersonalSummary",
  "SharingRule",
  "SharingRulePerson",
  "ProjectDocument",
  "ProjectBrief",
  "ProjectTemplate",
]);

const READS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);
const FILTERED_WRITES = new Set([
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
]);
const CREATES = new Set(["create", "createMany", "createManyAndReturn"]);

export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

type Args = { where?: Record<string, unknown>; data?: unknown; create?: unknown; update?: unknown };

function withCompany(data: unknown, companyId: string, model: string): Record<string, unknown> {
  const record = { ...(data as Record<string, unknown>) };
  if (record.companyId !== undefined && record.companyId !== companyId) {
    throw new TenantScopeError(`${model}: write to another company rejected.`);
  }
  // Whoever writes through the relation (company: { connect }) cannot choose the company.
  if ("company" in record) {
    throw new TenantScopeError(`${model}: use the implicit companyId, not the company relation.`);
  }
  record.companyId = companyId;
  return record;
}

export function scopeToCompany(client: PrismaClient, companyId: string) {
  if (!companyId) throw new TenantScopeError("No company in the session.");

  return client.$extends({
    name: "tenant-scope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const a = (args ?? {}) as Args;
          // The rebuilt arguments keep the shape of the original request; TypeScript just cannot
          // prove it for every table at once.
          const run = (next: Args) => query(next as typeof args);

          // The company itself: only the session's can be read or changed.
          if (model === "Company") {
            if (
              ![
                "findUnique",
                "findUniqueOrThrow",
                "findFirst",
                "findFirstOrThrow",
                "update",
              ].includes(operation)
            ) {
              throw new TenantScopeError(
                `Company.${operation} is not allowed in the scoped client.`,
              );
            }
            // Added to the requested filter (does not replace it): asking for another company gives
            // null.
            return run({ ...a, where: { id: companyId, AND: [a.where ?? {}] } });
          }

          if (!TENANT_MODELS.has(model as Prisma.ModelName)) {
            throw new TenantScopeError(`${model} is not a company table.`);
          }

          if (READS.has(operation) || FILTERED_WRITES.has(operation)) {
            if (a.where && "companyId" in a.where && a.where.companyId !== companyId) {
              throw new TenantScopeError(`${model}: read from another company rejected.`);
            }
            const next: Args = { ...a, where: { ...a.where, companyId } };
            if (a.data !== undefined && !Array.isArray(a.data)) {
              const data = a.data as Record<string, unknown>;
              if ("companyId" in data && data.companyId !== companyId) {
                throw new TenantScopeError(`${model}: changing company is not allowed.`);
              }
            }
            return run(next);
          }

          if (CREATES.has(operation)) {
            const data = Array.isArray(a.data)
              ? a.data.map((row) => withCompany(row, companyId, model))
              : withCompany(a.data, companyId, model);
            return run({ ...a, data });
          }

          if (operation === "upsert") {
            return run({
              ...a,
              where: { ...a.where, companyId },
              create: withCompany(a.create, companyId, model),
            });
          }

          throw new TenantScopeError(
            `${model}.${operation} is not supported in the scoped client.`,
          );
        },
      },
    },
  });
}

export type ScopedDb = ReturnType<typeof scopeToCompany>;
