// tasks.create: the one place a task is created on behalf of a user or the AI.
// The company and creator come from the context, never from the input; every
// referenced id must belong to that company.
import {
  type ActionContext,
  type ActionDefinition,
  assertActiveMember,
  assertCanExecute,
  assertRowInCompany,
  type JsonObject,
  MEMBER_ROLES,
  validateFields,
} from "./contracts.ts";

export const TASK_CREATE: ActionDefinition = {
  name: "tasks.create", description: "Opret en intern opgave", requiredRoles: MEMBER_ROLES,
  requiredFields: { title: "string" },
  optionalFields: { description: "string", priority: "string", due_date: "date", assigned_to: "uuid", lead_id: "uuid", deal_id: "uuid" },
  risk: "low", connector: "internal", rollback: "Opgaven kan slettes eller markeres annulleret.",
};

export interface CreatedTask { id: string; title: string; status: string }

export function validateTaskCreate(input: unknown): JsonObject {
  return validateFields(TASK_CREATE, input);
}

export async function executeTaskCreate(ctx: ActionContext, rawInput: unknown): Promise<CreatedTask> {
  assertCanExecute(TASK_CREATE, ctx.roles);
  const input = validateTaskCreate(rawInput);
  // Leads and customers share the customers table; a task's lead_id may point at either.
  await assertActiveMember(ctx.db, input.assigned_to, ctx.companyId, "Den ansvarlige");
  await assertRowInCompany(ctx.db, "customers", input.lead_id, ctx.companyId, "Leadet");
  await assertRowInCompany(ctx.db, "deals", input.deal_id, ctx.companyId, "Dealen");
  const { data, error } = await ctx.db.from("tasks")
    .insert({ ...input, company_id: ctx.companyId, created_by: ctx.userId, status: "pending" })
    .select("id,title,status").single();
  if (error) throw new Error(error.message);
  return data;
}
