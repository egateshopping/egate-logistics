# Egate site v5: rebuilt with the three design skills

## design-taste-frontend (the build system and its checks)
- Kind: service. Deal: home hero split, Egate Shopping hero split with its own landed-price UI, services hero photo; nav-centre; footer-dark; close-type; rhythm surface-pairs; buttons solid.
- Brand colours through the kit (Egate Blue #1A2DD6, navy #111C33), type IBM Plex Sans (the kit's "plex" pairing) plus IBM Plex Sans Arabic, self-hosted in assets/fonts.
- Every section is exactly one or two screens, on the 12-column grid with equal edges; the hero alone on the first screen.
- Moment: picture-develops (a photograph develops once as it comes into view) on each page; hero entrance on load; the kit's hover and press layer.
- Store logos in their own colours (Simple Icons official files + the client's files); 62 stores by category; stores without an official logo file are set in type.
- Checks: gate PASS on the home page (one waiver: the client's own WhatsApp link). Copy lint: 0 FAIL, 0 WARN on all English pages. Layout check: no findings on the English shopping and services pages at 1440, 1024, 768 and 390.

## impeccable (craft floor and persuade mode)
- No eyebrow labels above headings; no same-size icon card grids; the main action in its working form (the product-link field) on the first screen of Egate Shopping.
- Focus rings, 48px fields with labels you can see, errors under the field, contrast at AA or better.

## emil-design-eng (interaction polish)
- Strong ease-out curve, named transitions only, hover gated to fine pointers, 0.97 press on tiles, 2px lift, no scale-from-zero, reduced-motion respected.

## Files
- ar/, en/ and the site root (English) for home, services and shopping. assets/kit is the kit runtime (CSS and JS), assets/egate.css and assets/egate.js are this site's own.
- Photos: warehouse, truck and boxes, each with 800 and 1200 px versions for phones.
