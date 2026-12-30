// The assistant's create_task tool. The task is created at once (no approval),
// through the shared tasks.create executor. Membership and roles are looked up
// here from the signed-in user, never taken from the model's arguments, and
// only the tool's own fields are passed on: anything else the model sends
// (company_id, created_by, ids) is dropped. No URL imports: tests load this.
import { type Db, resolveActionContext } from "../_shared/actions/contracts.ts";
import { executeTaskCreate } from "../_shared/actions/tasks.ts";

export interface CreateTaskArgs { title?: unknown; description?: unknown; priority?: unknown; due_date?: unknown }

export async function runCreateTaskTool(
  db: Db, userId: string, companyId: string, args: CreateTaskArgs, execute = executeTaskCreate,
): Promise<{ success: boolean; result: string }> {
  const { title, description, priority, due_date } = args;
  try {
    const ctx = await resolveActionContext(db, userId, companyId);
    await execute(ctx, {
      title,
      description: description || null,
      priority: priority || "medium",
      due_date: due_date || null,
    });
  } catch (e) {
    return { success: false, result: `Opgave fejl: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { success: true, result: `✅ Opgave oprettet: "${title}"${due_date ? ` (deadline: ${due_date})` : ""}` };
}
