import type { Handler } from "@netlify/functions";
import { Resend } from "resend";

export const handler: Handler = async (event) => {
  const params = new URLSearchParams(event.body ?? "");
  const email = params.get("email");
  if (!email) return { statusCode: 400, body: "missing email" };
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: "hello@studio.example.com",
    to: process.env.CONTACT_TO_EMAIL!,
    subject: "New subscriber",
    text: email,
  });
  return { statusCode: 302, headers: { Location: "/thanks" }, body: "" };
};
