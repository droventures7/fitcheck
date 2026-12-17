import Image from "next/image";
import { supabaseServer } from "@/lib/supabase-server";

export const revalidate = 60; // ISR

export default async function Dashboard() {
  const supabase = await supabaseServer();
  const { data: notes } = await supabase.from("notes").select("id, title, cover_url").order("created_at", { ascending: false });
  return (
    <main>
      {notes?.map((n) => (
        <article key={n.id}>
          {n.cover_url && <Image src={n.cover_url} alt="" width={320} height={180} />}
          <h2>{n.title}</h2>
        </article>
      ))}
    </main>
  );
}
