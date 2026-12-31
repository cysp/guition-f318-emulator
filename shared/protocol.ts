import * as v from "valibot";

export type Action =
  | "a"
  | "b"
  | "reset"
  | "restart"
  | "yield"
  | "up"
  | `${"down" | "move"}:${number},${number}`;

const status = v.object({
  generation: v.number(),
  state: v.picklist(["Restarting", "Running", "Stopped"]),
  controller: v.boolean(),
  serial: v.string(),
  diagnostics: v.string(),
  stats: v.record(v.string(), v.string()),
  warning: v.string(),
});

export type Status = v.InferOutput<typeof status>;

export function readStatus(text: string) {
  return v.parse(status, JSON.parse(text));
}
