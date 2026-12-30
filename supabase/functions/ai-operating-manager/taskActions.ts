// The operating manager's tasks.create handler. Proposal, policy, approval,
// audit and idempotency stay in index.ts; what a task may contain and how it
// is created is the shared executor's job. No URL imports: tests load this.
import type { Db, JsonObject, Role } from "../_shared/actions/contracts.ts";
import { executeTaskCreate, TASK_CREATE } from "../_shared/actions/tasks.ts";

export { TASK_CREATE };

/** Runs an already proposed (and approved or policy-claimed) tasks.create. */
export function executeTaskAction(db: Db, companyId: string, userId: string, roles: Role[], input: JsonObject, execute = executeTaskCreate) {
  return execute({ db, companyId, userId, roles }, input);
}
