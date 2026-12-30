// The operating manager's tasks.create handler and who may act. Proposal,
// policy, approval, audit and idempotency stay in index.ts; what a task may
// contain and how it is created is the shared executor's job, and who is acting
// is the shared resolveActionContext's. No URL imports: tests load this.
import { ActionRefused, type Db, type JsonObject, resolveActionContext, type Role } from "../_shared/actions/contracts.ts";
import { executeTaskCreate, TASK_CREATE } from "../_shared/actions/tasks.ts";

export { TASK_CREATE };

/**
 * The signed-in user's roles in this company, for proposing and for executing:
 * an active member here, roles of this company only. A refusal is the answer
 * to give (403); any other failure is thrown.
 */
export async function resolveOperatingManagerRoles(db: Db, userId: string, companyId: string): Promise<{ roles: Role[] } | { refused: string }> {
  try {
    const { roles } = await resolveActionContext(db, userId, companyId);
    return roles.length ? { roles } : { refused: "No workspace role" };
  } catch (e) {
    if (e instanceof ActionRefused) return { refused: e.message };
    throw e;
  }
}

/** Runs an already proposed (and approved or policy-claimed) tasks.create. */
export function executeTaskAction(db: Db, companyId: string, userId: string, roles: Role[], input: JsonObject, execute = executeTaskCreate) {
  return execute({ db, companyId, userId, roles }, input);
}
