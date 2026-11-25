import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import type { Express } from "express";
import { getEmailQueue, getIndexQueue, getMaintenanceQueue } from "../queues/queues";
import { requireAdmin } from "../middleware/adminAuth";

export function mountQueueDashboard(app: Express) {
  const adapter = new ExpressAdapter();
  adapter.setBasePath("/admin/queues");
  createBullBoard({
    queues: [
      new BullMQAdapter(getEmailQueue()),
      new BullMQAdapter(getIndexQueue()),
      new BullMQAdapter(getMaintenanceQueue()),
    ],
    serverAdapter: adapter,
  });
  app.use("/admin/queues", requireAdmin, adapter.getRouter());
}
