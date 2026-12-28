# AI agent evaluations (2026-12-27)

| What | Result | Meaning |
|---|---|---|
| Journey script with a scripted model behind the real Mastra agent | run in CI | wiring: prompt carries confirmed knowledge, output is validated, policy gate and provider are used, unsafe answers are not sent |
| Policy and approval tests (pgTAP) | run in CI | AI actions need a policy or a person |
| Live model quality (`closer-eval.yml`, `intelligence-eval.yml`) | NOT RUN in this audit | needs a paid model key and approval of the cost |
| Cost and latency per agent run | NOT MEASURED | |

No claim is made about how well the agents answer real customers. `docs/launch/AI_AGENT_VERIFICATION.md` holds earlier work and was not re-verified.
