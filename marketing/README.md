# Egate marketing site (v5)

Static pages in Arabic (`/ar/`) and English (`/en/`, also the root). Built from `egate-v5/tools/build.py`;
deployed as its own Cloudflare Pages project with no build command and `marketing` as the output folder.
The shopping page's price form calls `https://bmyrmlsqlxdmpiznjqbb.supabase.co/functions/v1/quote`.
