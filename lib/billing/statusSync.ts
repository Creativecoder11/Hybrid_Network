import "server-only";
import { connectDB } from "@/lib/db/connect";
import { Invoice } from "@/models/Invoice";
import { startOfToday } from "@/lib/utils/timezone";

/** Flips any DUE (or unsent SENT) invoice past its due date (Sydney time) to OVERDUE. Call before reading invoice lists. */
export async function syncOverdueStatuses(): Promise<void> {
  await connectDB();
  await Invoice.updateMany(
    { status: { $in: ["SENT", "DUE"] }, dueDate: { $lt: startOfToday() } },
    { $set: { status: "OVERDUE" } }
  );
}
