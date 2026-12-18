import { handleSchedule } from "@vercel/schedules";
import { workspaceService } from "../server/blob.mjs";

export const POST = handleSchedule(async () => {
  if (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === "production") {
    await workspaceService.closeMonths();
  }
});
