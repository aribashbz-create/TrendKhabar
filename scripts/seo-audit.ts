import { runPrePublishSeoAudit } from '../src/lib/seoChecklist.ts';
import { analyzeInternalLinking } from '../src/lib/internalLinking.ts';
import { getPublicSeoSnapshot, snapshotToArticles } from '../server/seoService.ts';
import type { Category, NavItem } from '../src/types/news.ts';

async function main() {
  const targetUrl = process.argv[2] || 'https://www.trendkhabar.com';
  console.log(`\n============================================================`);
  console.log(`TREND KHABAR — INTERNAL LINKING & PRE-PUBLISH SEO AUDIT`);
  console.log(`Target Base URL: ${targetUrl}`);
  console.log(`============================================================\n`);

  // 1. Live Firestore Internal Linking Analysis
  const snap = await getPublicSeoSnapshot();
  const articles = snapshotToArticles(snap);
  const categories: Category[] = snap.categories.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    displayOrder: c.displayOrder,
  }));
  const navigation: NavItem[] = snap.navigation.map((n) => ({
    id: n.id,
    label: n.label,
    href: n.href,
    location: n.location,
    displayOrder: n.displayOrder,
    isActive: n.isActive,
  }));

  const linkingReport = analyzeInternalLinking({
    posts: articles,
    categories,
    navigation,
    siteOrigin: 'https://www.trendkhabar.com',
  });

  console.log(`--- PART 1: INTERNAL LINKING AUDIT ---`);
  console.log(`Published Articles: ${linkingReport.totalPublishedArticles}`);
  console.log(`Categories: ${linkingReport.totalCategories}`);
  console.log(`Orphan Articles (raw Firestore body graph before SSR enrichment): ${linkingReport.orphanArticlesInBodyGraph.length}`);
  for (const oa of linkingReport.orphanArticlesInBodyGraph) {
    console.log(`  - [ORPHAN ARTICLE] ${oa.title} (${oa.url}) [Category: ${oa.categorySlug}]`);
  }
  console.log(`Contextual Orphan / Unlinked Category Pages: ${linkingReport.orphanCategoriesInEditorialGraph.length}`);
  for (const oc of linkingReport.orphanCategoriesInEditorialGraph) {
    console.log(
      `  - [UNDERLINKED CATEGORY] ${oc.name} (${oc.url}) — posts: ${oc.publishedArticleCount}, inHeaderNav: ${oc.inHeaderNav}, inBodyLinks: ${oc.incomingArticleBodyLinks}`,
    );
  }
  console.log(`Articles with <3 raw body links (auto-enriched at SSR/read time): ${linkingReport.articlesWithFewerThanThreeBodyRelatedLinks.length}`);
  for (const art of linkingReport.articlesWithFewerThanThreeBodyRelatedLinks) {
    console.log(
      `  - ${art.slug}: rawBodyPostLinks=${art.outgoingArticleLinksInBody}, guaranteedRenderedRelated=${art.guaranteedRelatedCount}, deskLinks=${art.outgoingCategoryLinksInBody}`,
    );
  }
  console.log(`Generic/Non-descriptive anchors in article bodies: ${linkingReport.genericAnchorIssues.length}`);
  console.log(`Top Suggested Contextual Internal Links (${linkingReport.suggestedLinks.length} total):`);
  for (const s of linkingReport.suggestedLinks.slice(0, 12)) {
    console.log(
      `  * From "/post/${s.sourceArticleSlug}" -> "${s.targetUrl}" | Anchor: "${s.anchorText}" | Reason: ${s.reason}`,
    );
  }

  // 2. Live HTTP Pre-Publish SEO Audit (11 checks)
  console.log(`\n--- PART 2: PRE-PUBLISH SEO VERIFICATION CHECKLIST (11 CHECKS) ---`);
  const seoReport = await runPrePublishSeoAudit(targetUrl);
  console.log(`Audited Public URLs (${seoReport.discoveredUrls.length}): ${seoReport.discoveredUrls.join(', ')}`);
  console.log('');
  for (const check of seoReport.checks) {
    console.log(`[${check.status}] #${check.id} ${check.name}`);
    console.log(`       ${check.summary}`);
    if (check.details.length > 0) {
      for (const d of check.details) {
        console.log(`       ! ${d}`);
      }
    }
  }

  const articlePages = seoReport.pages.filter((p) => p.path.startsWith('/post/'));
  if (articlePages.length > 0) {
    console.log(`\n--- RAW HTML STATIC INTERNAL LINK SUMMARY ---`);
    for (const p of articlePages) {
      console.log(
        `  ${p.path}: tk-contextual-links=${p.hasContextualLinksInRawHtml ? 'YES' : 'NO'}, postLinks=${p.rawPostLinkCount}, categoryLinks=${p.rawCategoryLinkCount}, genericAnchors=${p.genericAnchorsFound.length}`,
      );
    }
  }

  console.log(`\nOverall Verdict: ${seoReport.overallStatus} (${seoReport.passedCount}/${seoReport.totalChecks} checks passed)`);

  if (seoReport.overallStatus !== 'PASS') {
    process.exitCode = 1;
  }
}

void main();
