/** Sitemap of the offer portal, built from what is public right now. */
export function portalSitemap(siteUrl: string, rows: Array<{ slug: string; offer_id: string }>): string {
  const paths = ["/da/tilbud"];
  const companies = new Set<string>();
  for (const r of rows) {
    if (!companies.has(r.slug)) { companies.add(r.slug); paths.push(`/da/tilbud/${r.slug}`); }
    paths.push(`/da/tilbud/${r.slug}/${r.offer_id}`);
  }
  const base = siteUrl.replace(/\/$/, "");
  const urls = paths.map((p) => `  <url><loc>${base}${encodeURI(p).replace(/&/g, "&amp;")}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
