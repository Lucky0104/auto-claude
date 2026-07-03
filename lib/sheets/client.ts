import { google } from "googleapis";
import { env } from "@/lib/env";

/**
 * Reads the tenant's response sheet with a Google service account.
 * The tenant shares their sheet with GOOGLE_SERVICE_ACCOUNT_EMAIL (Viewer).
 */
export async function readSheetValues(
  spreadsheetId: string,
  range = "A1:Z300",
): Promise<string[][]> {
  const e = env();
  if (!e.GOOGLE_SERVICE_ACCOUNT_EMAIL || !e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    throw new Error(
      "Google service account is not configured (GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY)",
    );
  }

  const auth = new google.auth.JWT({
    email: e.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });

  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({ spreadsheetId, range });
  return (res.data.values ?? []) as string[][];
}
