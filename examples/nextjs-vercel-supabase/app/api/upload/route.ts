import { writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { supabaseServer } from "@/lib/supabase-server";

export const runtime = "nodejs";

// Resizes an uploaded cover image, writes a temp copy, then stores it in Supabase Storage.
export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file") as File;
  const resized = await sharp(Buffer.from(await file.arrayBuffer())).resize(1200).webp().toBuffer();
  const tmp = path.join("/tmp", `${crypto.randomUUID()}.webp`);
  await writeFile(tmp, resized);
  const supabase = await supabaseServer();
  const key = `covers/${path.basename(tmp)}`;
  await supabase.storage.from("covers").upload(key, resized, { contentType: "image/webp" });
  return Response.json({ key });
}
