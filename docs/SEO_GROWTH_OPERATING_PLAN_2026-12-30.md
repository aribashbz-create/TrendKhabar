# TrendKhabar SEO & Editorial Operating Plan
Prepared: 30 December 2026

## 1. Decisions
- Publish three source-verified evergreen guides per week (12 per four-week month; 36 planned over 90 days). This is the team's capacity target, not a Google ranking rule.
- First focus: Pakistan tax/FBR guides and Pakistan solar/electricity explainers. Keep these two clusters for the first four weeks.
- Pakistan first. Test UK and Gulf diaspora content only when Search Console shows real impressions or keyword research validates demand. Do not start with broad US finance or technology head terms.
- Preserve the existing React 19 + Vite SSR + Cloudflare Pages + Firebase production architecture. The latest main-branch commit says Firebase remains the production source of truth. This SEO work does not trigger a Supabase cutover, database reset, auth change or migration.
- Do not apply for AdSense based on an arbitrary article count. Apply only after original content, publisher identity, policies, UX and indexing have been reviewed.

## 2. Reconcile audits with current code

### Already represented in current main-branch code
- Redirects consolidate non-www and HTTP requests to HTTPS www.
- Standard sitemap generation excludes empty categories.
- SSR bootstrap calculates published category counts and removes empty categories from public navigation.
- Public footer no longer exposes Admin Login.
- Admin routes receive a noindex directive in server-generated HTML.
- Google News sitemap generation uses the Google News namespace and a 48-hour window; older evergreen pages remain in the standard sitemap.
- robots policy permits normal public crawling and disallows admin/API paths.
- Existing SEO workflow and pre-publish audit cover sitemap health, canonical/SSR output, JSON-LD, robots, route status and publishing checks.

### Code issue patched in this PR
The related-article selector previously filled its minimum count with the newest remaining stories even when they had no shared category, topic tag or meaningful keyword overlap. This can make a tax guide recommend a cricket article. The proposed patch returns only relevant same-category or cross-category recommendations. It intentionally returns fewer links rather than padding with unrelated stories.

### Still needs live verification
- Whether /latest and category pages become fresh after a publish/update, including Cloudflare edge-cache invalidation.
- Actual privacy-policy wording and CMP configuration.
- Real author names, bios, experience and editorial accountability.
- Current category/tag routes and their value to readers.
- Cloudflare WAF behaviour for Google, Bing, OAI and Perplexity crawlers.
- Current Core Web Vitals, raw response headers, mobile rendering and indexation.
- Whether GSC and GA4 credentials are connected and returning live reports.

A code safeguard is not proof that the deployed site is behaving correctly. Do not repeat fixes that are already in main unless live testing shows they are still failing.

## 3. Three-AI workflow: one responsibility per model

Do not ask all three models to write competing drafts. Pass one shared source pack from stage to stage.

### Gemini — demand and official-source research
Use Gemini for GSC query × page × country × device analysis, Keyword Planner/Trends checks, search-intent grouping, and finding the latest primary documents from FBR, NEPRA, Power Division, SBP, NADRA and HEC. Require a source table with exact document title, issuer, issue/effective date, relevant clause and URL. Estimates must be labelled; no invented search volumes.

### Grok — live SERP and audience-problem challenge
Use Grok to review current Google/Bing result pages, competitor pages, recurring public user questions and gaps in competitor coverage. Require dated SERP observations, competitor URLs, common reader problems, differentiation opportunities and risks. Social posts are discovery signals, not legal authority.

### Claude — editorial architecture and first draft
Use Claude to turn the approved brief and source pack into a focused outline and first draft, with useful tables, steps, examples, checklists and screenshot plans. Every unsupported factual claim must be marked [SOURCE NEEDED]. No invented experience, quotations, numbers or source links.

### ChatGPT — integration, verification and publishing gate
Use ChatGPT to reconcile the three outputs, verify material facts against primary sources and a second reliable source where possible, check freshness/jurisdiction/assumptions, detect cannibalisation, finalise metadata/internal links/schema and produce the CMS-ready package. A named human editor remains responsible for approval. AI output is not an independent source or a substitute for expert review.

## 4. Weekly cadence

Three articles per week:
1. One practical tax/FBR how-to.
2. One solar/electricity explainer, comparison or worked example.
3. One supporting guide selected from GSC demand and cluster gaps; alternate tax and solar.

Suggested four-week calendar. These are candidate topics, not confirmed-volume keywords. Validate against GSC, Keyword Planner and live SERPs before commissioning. Refresh an existing URL instead of creating a duplicate.

### Week 1
1. How to Check FBR ATL Status Online: SMS, Portal and Common Errors
2. Pakistan Electricity Bill Explained: Units, Slabs, Taxes and Key Charges
3. FBR IRIS Login and OTP Problems: Causes and Safe Troubleshooting

### Week 2
4. Net Billing Solar ROI in Pakistan: Worked Examples and Assumptions
5. FBR Filer vs Non-Filer: What Changes for Individuals?
6. What Size Solar System Do You Need? Load, Units and Self-Consumption

### Week 3
7. FBR Wealth Statement (Form 116): Assets, Liabilities and Reconciliation
8. Solar Battery vs Exporting Excess Electricity: Cost and Usage Scenarios
9. Protected Electricity Consumer Rules in Pakistan: Eligibility and Bill Examples

### Week 4
10. Freelancer Income Tax in Pakistan: Registration, Records and Return Basics
11. Why Solar Bills Differ: Import Units, Export Units and Billing Checks
12. Common FBR IRIS Return Errors and How to Resolve Them

### Article acceptance criteria
- One clear reader problem and one primary search intent.
- Direct answer near the start, followed by jurisdiction and last-verified date where needed.
- Official primary sources for rules, dates, fees, rates and eligibility; second reliable source for material claims where available.
- Original value: tested steps, redacted screenshots, worked calculations with assumptions, comparison tables or expert-reviewed explanations.
- Contextual links to relevant cluster pages; relevant links from older articles.
- Real author/reviewer identity where the topic requires it.
- Unique title and meta description; descriptive H2/H3 headings.
- No forced word count, keyword stuffing, copied competitor structure or invented first-hand experience.

## 5. Existing articles to improve first

1. Tax-filer guide: Claude's audit reports an incorrect ATL SMS instruction. FBR's official page says individuals send ATL + one space + 13-digit CNIC to 9966; AOPs/companies use ATL + one space + 7-digit NTN. Verify the live CMS page, correct only if the error remains, add a dated correction note and link directly to FBR.
2. Net metering vs net billing guide: re-check all rates and legal claims against the current NEPRA legal register, not just the original February 2026 regulations. NEPRA lists later amendments including S.R.O. 709(I)/2026 dated 28 April 2026 and S.R.O. 1330(I)/2026 dated 6 August 2026. Distinguish existing agreements from new applications and show all calculation assumptions.
3. Other news explainers: preserve pages already earning clicks. Use GSC before rewriting; consolidate only when two URLs demonstrably target the same intent.

## 6. Editorial-accountability and evidence publish gate

The CMS now preserves a supplied author profile photo and does not invent biographies, reporting beats, job titles or experience when profile details are missing. The author archive and article attribution surface a supplied profile photo and display a transparent message when no biography has been provided. Editors must confirm author names, biographies, profile images and reviewer identities against real newsroom records; schema markup does not make an unverified claim true.

For tax, FBR, solar, net-metering/net-billing, electricity-bill and NEPRA guides, publishing is blocked until the visible article body contains:
- A link to a relevant official government, regulator or central-bank source.
- An ISO-format “Last verified: YYYY-MM-DD” (or last checked/reviewed) date that reflects the actual verification.
- A named human “Reviewed by: Full Name” line. An AI system is not the reviewer.
- A visible “How we verified”, “What we checked”, “Original evidence” or “Calculation method” section explaining the real checks, screenshots, steps or calculations performed.
- A substantive author biography supplied from verified newsroom facts.

This is a minimum editorial gate, not proof that a source was interpreted correctly or a first-hand check really occurred. The editor remains accountable for confirming the underlying evidence, removing private information from screenshots, and refusing to claim testing that was not performed. Existing published content is not silently rewritten; these gates apply when a draft is published or a story is updated through the CMS.

## 7. Data already represented in the website code

These are capabilities represented by application types/integrations, not proof that credentials are connected or every report is populated.

### Search Console
- Clicks, impressions, CTR, average position and daily trend.
- Top queries and pages.
- Country and device breakdown.
- Query × page × country intersections for identifying which existing URL receives a specific search query in each market. Use this to decide between refreshing a matching URL and commissioning a genuinely new intent.
- URL inspection status, Google-selected canonical and last crawl time.
- Sitemap status, discovered/indexed counts and recent submissions.
- SEO workflow events, sitemap health, technical issues and retries.
- Google integration health and permission status.
- Generative AI performance only where the property/report/API currently exposes it.

### GA4
- Today, last 7-day and last 28-day views, users and sessions.
- Top landing/article pages and engagement time.
- Acquisition sources/referrers.
- Country/device breakdown and realtime snapshot.

### CMS and technical
- Published, draft and scheduled article data; title, slug, excerpt, body, meta title/description, category, tags, image, publish/update times, author details, views and editorial flags.
- SEO pre-publish validation and internal-link audit.
- SSR route status, canonical/head metadata and JSON-LD generation.
- Standard sitemap, 48-hour News sitemap, robots policy, RSS and sitemap-health checks.
- Cache/snapshot generation and publish invalidation code.

### Not available in this audit session
- Authenticated live GSC exports or report payloads.
- Live GA4 landing-page/source/country/device reports.
- Full current Firestore CMS export and current published-page count.
- Cloudflare WAF/cache analytics, live response headers and origin logs.
- Lighthouse/PageSpeed or field Core Web Vitals measurements.
- Live AdSense account/application state and CMP dashboard state.
- Verified backlink profile or paid keyword-tool volume/difficulty exports.

## 8. Monday data pack

Export these from GSC and GA4 using consistent date windows:
- GSC query × page performance: clicks, impressions, CTR, position; last 28/90 days and 16-month trend.
- GSC query × page × country rows to separate Pakistan demand from other markets and stop duplicate/cannibalising topic creation.
- GSC countries and devices, preferably segmented by landing page.
- GSC indexing: indexed, crawled-not-indexed, discovered-not-indexed, duplicate, soft 404, blocked.
- GSC sitemaps: status, last read, discovered URLs and errors.
- GSC URL inspection: canonical, robots, page fetch, last crawl and verdict for priority pages.
- GSC Links: top linked pages and referring domains.
- GA4 landing pages: sessions, users, engaged sessions, engagement time and key events.
- GA4 acquisition: source/medium, sessions and engagement.
- GA4 country/device: users, sessions and engagement.
- Cloudflare: request status, cache status, WAF/bot events, 4xx/5xx and geography.
- PageSpeed: mobile and desktop field/lab data for homepage, category and article templates.

Use the internal SEO report first when its connections are healthy. Otherwise export the same reports manually. Sitemap submission is not proof of indexing.

## 9. Technical improvement backlog

| Priority | Action | Status |
|---|---|---|
| Critical | Verify ATL instruction in live CMS and correct if still wrong | Source-backed; CMS write not performed in this PR |
| Critical | Re-verify solar rates/eligibility against latest NEPRA amendments | Required before updating |
| High | Test cache invalidation after publish/update/delete on /latest, categories and article routes | Code path exists; production test pending |
| High | Remove unrelated related-story fallback | Patched in this PR with regression test |
| High | Replace generic bylines only after real author details are supplied | Real CMS identity data required |
| High | Inspect privacy policy/CMP; use Google-certified CMP with IAB TCF for personalised ads in EEA, UK and Switzerland | Live CMP/account state unavailable |
| High | Run existing pre-publish SEO audit against production URLs | Script exists; production run pending |
| Medium | Review cluster linking as each guide is published | Ongoing |
| Medium | Measure mobile/desktop field Core Web Vitals | GSC/PageSpeed data required |
| Medium | Check Cloudflare WAF for OAI-SearchBot, PerplexityBot and Bingbot before any bot-policy change | WAF logs unavailable |

No production deployment, Firestore content change, auth change, Cloudflare setting change or database migration is included in this PR.

## 10. AdSense and GEO guardrails
- Do not describe 30, 35 or 50 articles as Google's official minimum; such counts are editorial estimates, not published AdSense rules.
- Apply only when substantial original content, clear publisher/author identity, accurate policy pages, clean navigation, working pages, proper copyright/licensing and indexing have been reviewed.
- For personalised ads in EEA, UK or Switzerland, confirm a Google-certified CMP integrated with IAB TCF.
- AI assistance itself is not the differentiator. Repetitive scaled pages without original value create risk; human verification is mandatory.
- Google's current AI-search guide says foundational SEO and unique, accurate, helpful content are the basis. Special llms.txt, special AI schema and keyword-variant page factories are not required for Google Search.
- Measure AI visibility, do not promise it: GSC AI-feature data where available, GA4 referral sources, and a fixed monthly prompt set across Google AI features, ChatGPT Search, Perplexity and Copilot.

## 11. Author identity, E-E-A-T and structured-data safeguards

The current application already generates Person markup for article authors and ProfilePage markup for author routes. The Grok audit's claim that ProfilePage markup is missing is not accurate against the inspected branch code.

This PR improves entity consistency:
- Organization uses one stable `/#organization` ID.
- WebSite uses one stable `/#website` ID and points to the Organization.
- Article authors use the matching `/author/{slug}#person` ID and reference the Organization as their publisher/employer.
- ProfilePage mainEntity references the same Person ID rather than creating a second, disconnected Person object.
- Empty `sameAs` arrays are omitted.

What remains a real editorial/data gap:
- The author-page builder supports `jobTitle` and `sameAs`, but the current CMS/SSR author data path does not reliably provide verified per-author role and external-profile fields.
- Current author bios need human review and real, specific backgrounds. Do not invent qualifications, years of experience, employers, awards, photographs or social-profile URLs.
- Add per-author job title, verified bio, real profile photo and verified external profile URLs only after the contributor/editor confirms them.
- Add a visible reviewer for tax, finance and regulatory explainers only when a real qualified reviewer has reviewed the article.
- For first-hand process claims, document the exact verification step, date and evidence. Do not write “we tested” unless someone actually performed that test.
- Use real screenshots with private identifiers redacted, worked calculations with explicit assumptions, update notes and corrections.

Google describes E-E-A-T as a set of quality concepts rather than a single direct ranking factor. Its guidance says trust is most important and puts stronger emphasis on signals associated with E-E-A-T for topics that can affect financial stability or safety. Author schema helps identify a creator; it does not manufacture expertise or guarantee rankings, rich results or AI citations.

Use `NewsArticle` for actual news reporting and consider `Article`/`BlogPosting` for evergreen explainers when the CMS can explicitly distinguish the content type. Do not change schema types by guessing from titles or keywords.

Useful official guidance:
- Article author markup: https://developers.google.com/search/docs/appearance/structured-data/article
- ProfilePage markup: https://developers.google.com/search/docs/appearance/structured-data/profile-page
- Helpful, people-first content and E-E-A-T: https://developers.google.com/search/docs/fundamentals/creating-helpful-content

## 12. Weekly review

Monday:
1. Export GSC/GA4/Cloudflare data and record the baseline.
2. Review three article briefs for intent, differentiation and source completeness.
3. Check existing URL overlap and internal links before drafting.
4. Assign a real author and reviewer.
5. Approve only briefs with traceable factual evidence.

Friday:
1. Confirm new article URLs return 200 and include SSR body content, canonical, title, description and correct schema.
2. Check sitemap discovery and GSC indexing status separately.
3. Confirm no draft, private data or placeholder content is public.
4. Review corrections, user feedback, engagement and next week's topic evidence.

Decision rule: if evidence does not support a topic or claim, postpone it. Three strong articles each week is the target; three rushed AI rewrites is a failure.

## Official reference links
- FBR Active Taxpayer List SMS procedure: https://fbr.gov.pk/categ/active-taxpayer-list-income-tax/51147/30859/71169
- NEPRA Legal register and 2026 Prosumer Regulation amendments: https://nepra.org.pk/Legal.php
- Google Search Central AI search guidance: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide
- Google AdSense consent requirements for EEA, UK and Switzerland: https://support.google.com/adsense/answer/13554116
- Perplexity crawler guidance: https://docs.perplexity.ai/docs/resources/perplexity-crawlers
