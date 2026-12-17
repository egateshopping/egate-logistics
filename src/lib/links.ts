// A product link as written in the sheet: often without https:// and sometimes wrapped by Facebook
// (l.facebook.com/l.php?u=...). Without a scheme the browser opens it under the admin page, so every
// link goes through here: unwrap Facebook, drop its fbclid, add https://. Anything unsafe gives null.
export const productHref = (raw: string | null | undefined): string | null => {
  let s = (raw || '').trim();
  if (!s) return null;
  // a link pasted with words around it, or two links in one cell: take the first link
  const inText = s.match(/https?:\/\/[^\s<>"']+/i) || s.match(/(?:^|\s)((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s<>"']*)/i);
  if (inText) s = (inText[1] ?? inText[0]).trim();
  s = s.replace(/[.,،؛)\]]+$/, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  try {
    let u = new URL(s);
    if (/(^|\.)facebook\.com$/i.test(u.hostname) && u.pathname === '/l.php' && u.searchParams.get('u')) {
      u = new URL(u.searchParams.get('u')!);
    }
    u.searchParams.delete('fbclid');
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.')) return null; // a word, not a site
    return u.toString();
  } catch {
    return null;
  }
};

// A tracking number as typed: spaces and stray characters removed, then encoded for the URL.
export const trackNo = (n: string | null | undefined) => encodeURIComponent((n || '').replace(/\s+/g, ''));
