# Example: Next.js on Vercel with Supabase

A small test app for fitcheck. Not meant to be run. It contains the patterns fitcheck should detect:

- Next.js 15 App Router with ISR (`revalidate`) and `next/image`
- Supabase Auth through `@supabase/ssr` in `middleware.ts`
- Supabase Postgres + Storage
- Vercel Cron (`vercel.json`) calling `/api/cron/digest`, with `maxDuration`
- `sharp` (native module) and `fs.writeFile` to `/tmp` in `/api/upload`
- `@vercel/og` and `@vercel/analytics`
- Resend for email
