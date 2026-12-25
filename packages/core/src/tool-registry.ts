import type { ZodError, ZodType, ZodTypeDef } from "zod";
import { HarnessError } from "./errors.js";
import type {
  RegisteredTool,
  RiskLevel,
  ToolContext,
  ToolDefinition,
  ToolExecutionResult
} from "./types.js";

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register(tool: RegisteredTool): void {
    if (this.tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
    this.tools.set(tool.name, tool);
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  definitions(activeNames?: ReadonlySet<string>): ToolDefinition[] {
    return [...this.tools.values()]
      .filter((tool) => activeNames === undefined || activeNames.has(tool.name))
      .map((tool) => {
        const examples =
          tool.examples && tool.examples.length > 0
            ? `\nExamples: ${tool.examples
                .map((example) => JSON.stringify(example.arguments))
                .join("; ")}`
            : "";
        return {
          type: "function",
          function: {
            name: tool.name,
            description: `${tool.description}${examples}`.slice(0, 2_000),
            parameters: tool.parameters
          }
        };
      });
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  entries(): RegisteredTool[] {
    return [...this.tools.values()];
  }
}

export interface ToolSpec<TInput> {
  name: string;
  description: string;
  /** Zod schema; TInput is the parsed output type. */
  inputSchema: ZodType<TInput, ZodTypeDef, unknown>;
  /** JSON Schema derived from inputSchema and sent to the model. */
  parameters: Record<string, unknown>;
  riskLevel: RiskLevel;
  idempotent: boolean;
  timeoutMs?: number;
  execute(input: TInput, context: ToolContext): Promise<ToolExecutionResult>;
}

function invalidInput(error: ZodError): HarnessError {
  const issues = error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return new HarnessError("tool_invalid_input", `Invalid tool arguments: ${issues}`, {
    details: { issueCount: error.issues.length }
  });
}

/**
 * Binds a Zod schema to an executor so the agent can treat arguments as
 * untrusted input: validation always runs before execute.
 */
export function defineTool<TInput>(spec: ToolSpec<TInput>): RegisteredTool {
  const parse = (input: unknown): TInput => {
    const result = spec.inputSchema.safeParse(input);
    if (!result.success) throw invalidInput(result.error);
    return result.data;
  };

  return {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    riskLevel: spec.riskLevel,
    idempotent: spec.idempotent,
    ...(spec.timeoutMs === undefined ? {} : { timeoutMs: spec.timeoutMs }),
    validate: parse,
    execute: async (input: unknown, context: ToolContext) => spec.execute(parse(input), context)
  };
}
