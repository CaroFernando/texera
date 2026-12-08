import type { DashboardComputingUnit } from "@texera-v2/protocol";
import { z } from "zod";
import { apiFetch } from "./client";

const ComputingUnitSchema = z.object({
  cuid: z.number().int(),
  uid: z.number().int(),
  name: z.string(),
  creationTime: z.number(),
  type: z.enum(["local", "kubernetes"]),
  uri: z.string(),
});

const DashboardComputingUnitSchema = z.object({
  computingUnit: ComputingUnitSchema,
  status: z.enum(["Running", "Pending", "Failed", "Unknown", "Terminating"]),
  isOwner: z.boolean(),
  accessPrivilege: z.enum(["READ", "WRITE", "NONE"]),
  ownerName: z.string(),
});

/** Computing units the signed-in user can see (GET /api/computing-unit on the computing-unit managing service). */
export function listComputingUnits(): Promise<DashboardComputingUnit[]> {
  return apiFetch<DashboardComputingUnit[]>("/api/computing-unit", {
    schema: z.array(DashboardComputingUnitSchema),
  });
}
