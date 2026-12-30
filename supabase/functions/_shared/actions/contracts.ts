// The contract every registered action shares: who may run it, which fields it
// takes, and the checks that keep it inside one company. Callers (the operating
// manager, the assistant, inbound reactions) differ in how they ask and audit;
// what an action accepts and does is decided here, once.
//
// No URL imports: the tests load this file directly.

// deno-lint-ignore no-explicit-any
export type Db = any;
export type JsonObject = Record<string, unknown>;
export type Role = "system_admin" | "owner" | "company_admin" | "manager" | "employee" | "readonly" | "partner";
export type FieldType = "string" | "number" | "date" | "datetime" | "uuid" | "email" | "object";

export interface ActionDefinition {
  name: string;
  description: string;
  requiredRoles: Role[];
  requiredFields: Record<string, FieldType>;
  optionalFields?: Record<string, FieldType>;
  risk: "low" | "medium" | "high" | "critical";
  connector: "internal" | "email.send" | "integration" | "meta.ads";
  rollback: string | null;
}

/** Who is acting, for which company. Always resolved by the server, never taken from model or request input. */
export interface ActionContext {
  companyId: string;
  userId: string;
  roles: Role[];
  db: Db;
}

export const MEMBER_ROLES: Role[] = ["system_admin", "owner", "company_admin", "manager", "employee"];
export const MANAGER_ROLES: Role[] = ["system_admin", "owner", "company_admin", "manager"];

export class ActionRefused extends Error {}

export function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function validateField(name: string, type: string, value: unknown): string | null {
  if (type === "number") return typeof value === "number" && Number.isFinite(value) ? null : `${name} skal være et tal`;
  if (type === "object") return isObject(value) ? null : `${name} skal være et objekt`;
  if (typeof value !== "string" || !value.trim()) return `${name} skal være udfyldt`;
  if (type === "uuid" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) return `${name} er ikke et gyldigt id`;
  if (type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `${name} er ikke en gyldig email`;
  if (type === "date" && Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return `${name} er ikke en gyldig dato`;
  if (type === "datetime" && Number.isNaN(Date.parse(value))) return `${name} er ikke et gyldigt tidspunkt`;
  return null;
}

/** Rejects unknown fields (company_id, created_by, status … included) and checks every declared one. */
export function validateFields(definition: ActionDefinition, input: unknown): JsonObject {
  if (!isObject(input)) throw new Error("Action input skal være et objekt");
  const allowed = new Set([...Object.keys(definition.requiredFields), ...Object.keys(definition.optionalFields ?? {})]);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length) throw new Error(`Ukendte felter: ${unknown.join(", ")}`);
  for (const [name, type] of Object.entries(definition.requiredFields)) {
    const issue = validateField(name, type, input[name]);
    if (issue) throw new Error(issue);
  }
  for (const [name, type] of Object.entries(definition.optionalFields ?? {})) {
    if (input[name] !== undefined && input[name] !== null && input[name] !== "") {
      const issue = validateField(name, type, input[name]);
      if (issue) throw new Error(issue);
    }
  }
  return input;
}

export function canExecute(definition: ActionDefinition, roles: Role[]): boolean {
  return roles.some((role) => definition.requiredRoles.includes(role));
}

export function assertCanExecute(definition: ActionDefinition, roles: Role[]): void {
  if (!canExecute(definition, roles)) throw new ActionRefused(`Du har ikke rettighed til ${definition.description.toLowerCase()}`);
}

function present(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** The referenced row exists in this company. A failed lookup refuses. */
export async function assertRowInCompany(db: Db, table: string, id: unknown, companyId: string, label: string): Promise<void> {
  if (!present(id)) return;
  const { data, error } = await db.from(table).select("id").eq("id", id).eq("company_id", companyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionRefused(`${label} findes ikke i virksomheden`);
}

/** The user is an active member of this company: a profile here, and not deactivated here. A failed lookup refuses. */
export async function assertActiveMember(db: Db, userId: unknown, companyId: string, label: string): Promise<void> {
  if (!present(userId)) return;
  const { data: profile, error } = await db.from("profiles").select("user_id").eq("user_id", userId).eq("company_id", companyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!profile) throw new ActionRefused(`${label} er ikke medlem af virksomheden`);
  const { data: inactive, error: inactiveError } = await db.from("employee_profiles").select("id")
    .eq("user_id", userId).eq("company_id", companyId).eq("is_active", false).limit(1).maybeSingle();
  if (inactiveError) throw new Error(inactiveError.message);
  if (inactive) throw new ActionRefused(`${label} er deaktiveret`);
}

/**
 * Builds the context for a signed-in user from the database: their membership
 * of `companyId`, that they are not deactivated there, and their roles in that
 * company (rows without a company are the older global form and still count).
 */
export async function resolveActionContext(db: Db, userId: string, companyId: string): Promise<ActionContext> {
  if (!userId || !companyId) throw new ActionRefused("Ingen virksomhed tilknyttet");
  await assertActiveMember(db, userId, companyId, "Brugeren");
  const { data, error } = await db.from("user_roles").select("role")
    .eq("user_id", userId).or(`company_id.eq.${companyId},company_id.is.null`);
  if (error) throw new Error(error.message);
  const roles = [...new Set((data ?? []).map((row: { role: Role }) => row.role))] as Role[];
  return { companyId, userId, roles, db };
}
