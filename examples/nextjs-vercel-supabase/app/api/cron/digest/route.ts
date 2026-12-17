import { createClient } from "@supabase/supabase-js";
import { Resend } from "resend";

export const maxDuration = 60;

// Called daily by Vercel Cron (see vercel.json).
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("unauthorized", { status: 401 });
  }
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: users } = await admin.from("profiles").select("email").eq("digest", true);
  const resend = new Resend(process.env.RESEND_API_KEY);
  for (const u of users ?? []) {
    await resend.emails.send({ from: "digest@example.com", to: u.email, subject: "Your notes today", text: "..." });
  }
  return Response.json({ sent: users?.length ?? 0 });
}
