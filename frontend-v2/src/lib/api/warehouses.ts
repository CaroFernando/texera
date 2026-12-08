import { z } from "zod";
import { apiFetch } from "./client";

const WarehouseSchema = z.object({
  whid: z.number().int(),
  name: z.string(),
  // Display fields: Texera sends null for some of them (e.g. no avatar), so they must not fail the parse.
  lakekeeperWarehouseName: z.string().nullish(),
  flavor: z.string().nullish(),
  createdAtMillis: z.number().nullish(),
  ownerName: z.string().nullish(),
  ownerAvatar: z.string().nullish(),
});

const WarehouseStatusSchema = z.object({
  /** False when this deployment has per-user warehouses turned off; runs then need no warehouse. */
  enabled: z.boolean(),
  warehouses: z.array(WarehouseSchema),
});

export type Warehouse = z.infer<typeof WarehouseSchema>;
export type WarehouseStatus = z.infer<typeof WarehouseStatusSchema>;

/** Whether warehouses are enabled and which ones the signed-in user has (GET /api/warehouse/status). */
export function getWarehouseStatus(): Promise<WarehouseStatus> {
  return apiFetch<WarehouseStatus>("/api/warehouse/status", { schema: WarehouseStatusSchema });
}
