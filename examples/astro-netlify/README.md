# Example: Astro on Netlify

A small test app for fitcheck. Not meant to be run. It contains:

- Astro 5 static output with the `@astrojs/netlify` adapter
- `netlify.toml` redirects and headers
- Netlify Forms (`data-netlify="true"`) on the contact page
- A Netlify Function (`netlify/functions/subscribe.ts`) that sends email via Resend
