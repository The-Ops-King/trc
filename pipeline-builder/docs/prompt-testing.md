# 11-5 Pipeline Builder: System Prompt Test (v2 Part 5 prompt)

Source: "AI Lead Magnet Build Spec - Tiffany Rose.md" (Google Drive), Part 4 (questions) and Part 5 (system prompt). Tested 2026-12-08.

Method: 6 fictional LO answer sets were run through the Part 5 prompt exactly as written, with me acting as the model (one sample per set, not a live GHL AI step). Structural checks were scripted (section order, script count, WHO/WHY labels, sentence counts, reply-trigger question marks, Section 4 exact text, word count); judgment checks (personal opening, market details, promises) were done by reading. Word counts use `wc -w` in the default locale, which does not count a standalone em dash as a word; counts with em dashes included are shown in brackets. Nothing was sent anywhere and no GHL, Slack, email or SMS tool was used.

Caveat: these are simulated outputs. GHL's AI step will vary run to run, so before launch, paste these 6 answer sets into the real workflow (test contacts, then purge) and re-score them with the same checks.

## 1. Summary

**Result (v2 prompt as written):** 1 of 6 outputs passes every check (Set E, and only by 6 words). 59 of 66 applicable checks pass (89%). The 600-word cap fails 5 of 6. Two problems the checklist doesn't cover show up in most outputs: invented personal details (5/6) and markdown asterisks (6/6).

| Set | Profile | Words (wc -w) | 4 sections, order, names | Exactly 5 scripts | WHO + WHY labels | 3-5 sentences | Opens personal | Ends with reply trigger | Market details | S3 one line each | S4 exact text + [webinar link] | Under 600 words | No promises / guarantees / paid program | Vague -> assumption noted | Overall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | Realtor-dependent, 8/qtr | 700 [716] | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | **FAIL** | PASS | n/a | FAIL |
| B | Brand-new, 1 loan, 80 contacts | 630 [646] | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | **FAIL** | PASS | n/a | FAIL |
| C | Past-client veteran, 22/qtr, 1,500 DB | 711 [727] | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | **FAIL** | **FAIL** (soft guarantee) | n/a | FAIL |
| D | Online-lead LO, 6/qtr | 641 [658] | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | **FAIL** | PASS | n/a | FAIL |
| E | Vague / one-word answers | 594 [610] | PASS | PASS | PASS | PASS | PASS | PASS | n/a (no market given; used [your city]) | PASS | PASS | PASS (borderline) | PASS | PASS | PASS |
| F | Rural USDA + STR investors | 646 [662] | PASS | PASS | PASS | PASS | **FAIL** (Script 5 is a cold county-records contact) | PASS | PASS | PASS | PASS | **FAIL** | PASS | n/a | FAIL |
| C (v2.1) | re-run | 528 [539] | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | n/a | PASS |
| E (v2.1) | re-run | 480 [491] | PASS | PASS | PASS | PASS | PASS | PASS | n/a (placeholder) | PASS | PASS | PASS | PASS | PASS | PASS |

Extra observations (not on the original checklist):

| Set | Invented personal details | Longest script (words; ~75 = 30 sec spoken) | Script 1 WHO = Section 3 rank #1 | Markdown `**` in output | SPHERE SEGMENT line |
|---|---|---|---|---|---|
| A | Yes (names, "back in 2021", "expecting", "21-day closing", "New Jersey") | 78 (over) | Yes | Yes | None |
| B | Yes ("camping trip to McCall", "Aunt Linda", "Sacramento") | 67 | Yes | Yes | None |
| C | Yes ("your boys", "Jen", "2021", "Allen") | 80 (over) | Yes | Yes | None |
| D | Yes ("Sergeant Lopez", "Ohio", lease-end leads not in answers) | 65 | **No** (Script 1 = online leads; rank 1 = past clients) | Yes | None |
| E | No (no details to invent from; used brackets) | 64 | Yes | Yes | None |
| F | Yes ("Dale", "cabin near Table Rock") | 71 | **No** (Script 1 = local renters; rank 1 = past USDA buyers) | Yes | None |
| C v2.1 | No (brackets) | 54 | Yes | No | Present |
| E v2.1 | No (brackets) | 46 | Yes | No | Present |

### Derived "sphere segment" values (for M3's "[sphere segment from their answers]")

| Set | WHO of Script #1 as written | Short field value | Conflict with Section 3 #1? |
|---|---|---|---|
| A | Past clients who bought their first home 3-5 years ago (10 words) | past clients who bought 3-5 years ago | No |
| B | Former coworkers from your bank branch (6) | former coworkers from your bank branch | No |
| C | 2020-2021 refinance clients you haven't spoken to personally in years (10) | 2020-2021 refi clients you haven't called | No |
| D | Online leads from the last 6-18 months who never closed (10) | online leads who never closed | **Yes**: rank 1 is "your 40 past clients" |
| E | Past clients you've closed in the last 2-3 years (9) | past clients from the last 2-3 years (assumed) | No |
| F | Local families renting in Stone and Taney County outside town limits (11) | local renters in USDA-eligible areas | **Yes**: rank 1 is "past USDA buyers" |

**Extractable reliably as written? No.** There's no fixed field or delimiter. The WHO line arrives wrapped in markdown (`**WHO:**`), its length varies (4 to 17 words, one with a parenthetical list), Script 1 isn't tied to the top-ranked segment (it differs in 2 of 6 sets), and a GHL step would need a regex or a second AI call to pull "the first WHO: line". v2.1 adds a fixed last line, `SPHERE SEGMENT: <3-8 words>`, which a text-split or a second small AI step can read.

## 2. The 6 input sets (Q4-Q10 from Part 4)

### Set A: Test LO A (Realtor-dependent producer)
- Q4 Loans last 3 months: "8 closed, 2 more in underwriting."
- Q5 Where business comes from: "Realtors, probably 80%. Two agents in particular send me most of it. Maybe 1 a quarter from past clients."
- Q6 Database: "Around 250 past clients plus maybe 300 in my phone. Never really done anything with them besides a holiday card."
- Q7 Frustration: "I'm way too dependent on 2 agents. One of them just joined a team with an in-house lender and I'm nervous."
- Q8 Tried: "Facebook ads for first-time buyers, burned $1,500, got junk leads. Realtor lunch-and-learns work okay but take forever. Tried a monthly newsletter, nobody reads it."
- Q9 Market: "Charlotte NC, mostly south and east suburbs: Matthews, Mint Hill, Indian Trail. $325K-$550K. Mostly first-time buyers and move-ups, some relocation from up north."
- Q10 90 days: "I'd have at least a few deals a month that don't depend on any one agent. Want to feel like I own my pipeline."

### Set B: Test LO B (brand-new LO)
- Q4: "1. It was my cousin's refi."
- Q5: "Honestly nothing yet. I just got licensed in August. The one loan was family."
- Q6: "Maybe 80 people? Family, friends, people from my old job at the bank branch."
- Q7: "Nobody knows I do mortgages now. I post on Instagram and get likes from my mom."
- Q8: "Instagram posts about rates, sat at 2 open houses with an agent from my branch. Open houses got me 1 lead who ghosted."
- Q9: "Boise, Meridian, Nampa. $380K-$520K. Lots of first time buyers, people moving from California."
- Q10: "I'd have closed at least a few loans and have a routine I actually stick to every day."

### Set C: Test LO C (past-client-heavy veteran)
- Q4: "22 units last quarter, about 60/40 purchase/refi."
- Q5: "Past clients and repeat buyers, easily 65%. Rest is referrals from past clients and a handful of Realtors."
- Q6: "About 1,500 in the CRM. Roughly 900 past clients, the rest are sphere and old leads."
- Q7: "My CRM sends a monthly email and quarterly market update. Open rates are fine but nobody replies. It feels robotic. Also a big chunk of my 2020-2021 refi clients haven't heard from me personally in years."
- Q8: "Monthly newsletter (meh), annual client appreciation event at a brewery (great, but once a year), pop-bys at Halloween (good but a lot of work), tried a podcast for 6 months (no ROI)."
- Q9: "Collin County TX: Plano, Frisco, McKinney, Allen. $400K-$850K. Mostly move-up families, corporate relocations, some small investors buying rentals."
- Q10: "Replace the refi volume we lost with purchase business from my own database. 25-30 units a quarter without working weekends."

### Set D: Test LO D (online-lead LO)
- Q4: "6."
- Q5: "Online leads. Zillow and LendingTree mostly, a few from my company's website. Maybe 1 deal a quarter from a past client."
- Q6: "About 2,000 old leads in my CRM, and maybe 40 actual past clients."
- Q7: "Leads are getting more expensive every month and they're shopping 4 or 5 lenders. My contact rate is terrible."
- Q8: "Auto dialer (got complaints), drip texts (low replies), bought more leads (more cost, same close rate). Speed to lead helped a little."
- Q9: "Tampa Bay: Brandon, Riverview, Wesley Chapel. $300K-$450K. First-time buyers, a lot of VA buyers, some retirees moving down from the Midwest."
- Q10: "I'd stop buying leads, or at least cut it in half, and have past clients and referrals be a real part of my business."

### Set E: Test LO E (vague / one-word answers)
- Q4: "a few"
- Q5: "realtors mostly"
- Q6: "not sure"
- Q7: "everything lol"
- Q8: "lots"
- Q9: "here"
- Q10: "more loans"

### Set F: Test LO F (rural / investor market)
- Q4: "5: 3 USDA purchases and 2 DSCR loans for investors."
- Q5: "Split. Word of mouth in town, a couple of local agents, and 2 investors who buy a few short-term rentals a year."
- Q6: "300ish. Small town so I know a lot of people, plus maybe 15 investor contacts."
- Q7: "Not enough people in my county to market to, and social media feels pointless here. Investors are price shoppers on rate."
- Q8: "Ad in the local paper and sponsoring the high school football program (good for name recognition, can't track it). Facebook posts in local groups, some engagement. Tried cold calling investors from county records, hated it."
- Q9: "Rural southwest Missouri, Stone and Taney County around Branson. $180K-$350K for primary homes, USDA-eligible almost everywhere outside town. Investors buying short-term rentals near the lakes and the Branson strip, $250K-$450K."
- Q10: "A steady 3-4 loans a month split between local USDA buyers and investors who come back to me instead of shopping rate."

## 3. Outputs from the v2 prompt (as the model would return them, markdown included)

### Output A (700 words, wc -w)

```text
**SECTION 1 — Your Pipeline Read**
You closed 8 loans last quarter, and roughly 80% of them came through two Realtors, which means one agent's decision (like joining a team with an in-house lender) can cut your pipeline in half overnight. That's your dependency risk, and you already feel it. Your biggest opportunity is sitting untouched: about 250 past clients and 300 phone contacts who hear from you once a year by holiday card. In a move-up market like Matthews and Mint Hill, those past first-time buyers are your next borrowers and your best referral source.

**SECTION 2 — Your First 5 Video-Text Scripts**

**Script 1**
**WHO:** Past clients who bought their first home 3-5 years ago
**WHY:** They've built equity in a rising Matthews/Mint Hill market and many are outgrowing starter homes.
"Hey Jordan, it's [your name] — I was driving through Indian Trail today and thought of you and that first house we closed on back in 2021. Homes in your neighborhood have moved a lot since then, and I pulled a quick estimate of what your equity might look like now. No pitch, I just thought you'd want to see it. Want me to text it over?"

**Script 2**
**WHO:** Past clients who were expecting or newly married at closing
**WHY:** Life events drive move-up purchases, and you were part of their last one.
"Hi Priya, it's [your name] — I remember you two were expecting when we closed on the townhouse in Matthews, so your little one must be walking by now! A lot of families I've worked with are hitting the 'we need a yard' stage around now. If that's on your radar even a little, I'm happy to run what a move-up into the $450s could look like. Is that a someday thing or a this-year thing for you?"

**Script 3**
**WHO:** Phone contacts you know personally but have never done a loan for (friends, gym, church, former coworkers)
**WHY:** They trust you already but may not know you're the mortgage person.
"Hey Marcus, it's [your name] — saw your post about the new job and wanted to say congrats in person, well, on video. With all the folks relocating to Charlotte from up north, I'm hearing from a lot of renters trying to figure out when to buy. Do you know anyone in that spot right now?"

**Script 4**
**WHO:** Relocation buyers you closed in the last 2 years
**WHY:** Relocators often know other people planning the same move.
"Hey Dana, it's [your name] — it's been about a year since you moved down from New Jersey, so happy Charlotte-versary! I'm curious how Mint Hill is treating you compared to winters up north. A lot of my relocation clients say their friends back home start asking about the move once they've settled in. Anyone back there asking you about it yet?"

**Script 5**
**WHO:** The two Realtors who send you most of your business
**WHY:** Protecting the relationship matters while you diversify, and value-first contact keeps you top of mind.
"Hey Ashley, it's [your name] — I was thinking about that Indian Trail closing we got done in 21 days last month, and I wanted to say thanks again. I've noticed a lot of first-time buyers in the $325K-$400K range get tripped up by down payment questions, so I put together a quick one-page breakdown your buyers can use. Want me to send it your way for your next showing?"

**SECTION 3 — Your Who-to-Text-First List**
1. Past clients who bought 3-5 years ago — highest equity, highest trust, most likely to move up.
2. Past clients with life events — a new baby or new job is the clearest reason to reach out.
3. Relocation buyers — they open doors to friends planning the same move.
4. Personal phone contacts — warm, but they need to learn you're the mortgage person first.
5. Your two top Realtors — keep them warm, but don't let them be your only text this week.

**SECTION 4 — Your Next Step**
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]
```

### Output B (630 words, wc -w)

```text
**SECTION 1 — Your Pipeline Read**
You're about four months into originating with one closed loan, a family refi, so your production pattern is a starting line, not a pattern yet. Your dependency risk isn't Realtors; it's being invisible: your 80 contacts don't know you do mortgages now, and Instagram posts about rates aren't telling them. Your biggest opportunity is that your sphere is small but warm: former bank coworkers, friends and family who already trust you with money questions. In a Treasure Valley market full of first-time buyers and California transplants, each of those 80 people likely knows someone renting right now.

**SECTION 2 — Your First 5 Video-Text Scripts**

**Script 1**
**WHO:** Former coworkers from your bank branch
**WHY:** They know your work ethic firsthand and talk to customers about money every day.
"Hey Kelsey, it's [your name] — I miss our Monday morning branch huddles! I wanted you to hear it from me: I'm officially a loan officer now, helping people buy in Boise, Meridian and Nampa. If a customer ever mentions they're tired of renting, I'd love to be the person you send them to. Who's the one person at the branch I should catch up with next?"

**Script 2**
**WHO:** Friends in their late 20s and early 30s who rent
**WHY:** First-time buyers are the core of your market, and your friends are living that question right now.
"Hey Tyson, it's [your name] — still thinking about that camping trip to McCall last summer. Quick question since I'm in the mortgage world now: are you guys still renting in Meridian? A lot of people our age don't realize what a $400K home actually takes upfront, and I'm happy to run the numbers with zero pressure. Want me to send you a quick breakdown?"

**Script 3**
**WHO:** Family members beyond your cousin
**WHY:** Your cousin's refi proves family will trust you; the rest of the family may not know you can help them too.
"Hi Aunt Linda, it's [your name] — thank you again for the birthday card, it made my week. I just helped [cousin's name] with their refinance and it went really smoothly, so I wanted you to know I can help anyone in the family the same way. Do you know anyone thinking about buying or refinancing this year?"

**Script 4**
**WHO:** Friends who moved to Boise from California
**WHY:** Transplants know other Californians weighing the same move.
"Hey Sam, it's [your name] — can't believe it's been two years since you moved up from Sacramento! I'm working with a lot of California buyers moving to the Treasure Valley right now, and many are surprised by how the numbers compare. Is anyone back home asking you about making the move?"

**Script 5**
**WHO:** The open-house lead who went quiet
**WHY:** One no-response doesn't mean no interest; a value-first video can restart it.
"Hi Morgan, it's [your name] — we met at the open house in Meridian a few weeks back. I know buying can feel like a lot, so I put together a simple list of the three questions every first-time buyer in Nampa should ask before making an offer. Want me to send it over?"

**SECTION 3 — Your Who-to-Text-First List**
1. Former bank coworkers — warmest professional trust and daily contact with potential borrowers.
2. Renting friends — they are your market's first-time buyers.
3. Family — easy yeses, and your cousin's refi gives you a story.
4. California transplant friends — strong referral reach back home.
5. The open-house lead — low odds, but one easy follow-up costs nothing.

**SECTION 4 — Your Next Step**
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]
```

### Output C (711 words, wc -w)

```text
**SECTION 1 — Your Pipeline Read**
You closed 22 loans last quarter with about 65% coming from past clients and repeat buyers, which makes you one of the rare LOs whose business already runs on relationships, not Realtors. Your risk is quieter: your CRM is doing the talking, and a big group of 2020-2021 refi clients hasn't heard your actual voice in years, so that loyalty is slowly cooling. Your biggest opportunity is those 900 past clients in Collin County, many of them move-up families sitting on equity in Plano, Frisco and McKinney. Personal video texts to that group are how your own database replaces the refi volume you lost.

**SECTION 2 — Your First 5 Video-Text Scripts**

**Script 1**
**WHO:** 2020-2021 refinance clients you haven't spoken to personally in years
**WHY:** They trusted you once, have built equity since, and are overdue for a real human touch.
"Hey Chris, it's [your name] — I was looking back at the refi we did together in 2021 and realized it's been way too long since I actually said hi. Homes around Allen have changed a lot since then, and a few of my clients from that same year are using their equity to move up. I'm not calling with an offer, I just wanted to check in on you and the family. How's the house treating you these days?"

**Script 2**
**WHO:** Past purchase clients who bought starter or mid-size homes 4-7 years ago
**WHY:** Move-up families are the core of your market and these clients are hitting that stage.
"Hi Rachel, it's [your name] — I still remember your boys running around the empty living room on closing day in McKinney. They have to be in middle school by now! A lot of families from that era are looking at Frisco and Prosper for more space and newer schools. Is a bigger place anywhere on your radar for the next year or two?"

**Script 3**
**WHO:** Guests who attended your annual client appreciation event at the brewery
**WHY:** They already showed up for you in person, so they're your warmest, most engaged clients.
"Hey Tom, it's [your name] — thanks again for coming out to the brewery event, it was great seeing you and Jen there. I've been hearing from a lot of people about corporate relocations into Plano right now, with all the new headquarters around Legacy West. If anyone at your company is moving in from out of state, I'd love to help them get oriented. Anybody come to mind?"

**Script 4**
**WHO:** Small investor clients who've bought rentals with you
**WHY:** Investors buy repeatedly and need a lender who's proactive, not just responsive.
"Hey Mike, it's [your name] — hope the rental in Allen is still cash-flowing for you. I've been watching a few McKinney neighborhoods where rents are holding up well against prices in the $400Ks. I'm happy to run the numbers on one if you're thinking about adding a door this year. Want me to send over what I'm seeing?"

**Script 5**
**WHO:** Sphere contacts and old leads in your CRM who never closed
**WHY:** They've been getting your emails for years and already know your name.
"Hi Angela, it's [your name] — you've probably seen my monthly emails pop up, and I wanted to put a face and a voice to them for once. A lot of people I talk to in Collin County are trying to figure out whether to buy now or wait, and the honest answer depends on a couple of numbers. If you're still thinking about a move, I'm happy to walk through yours. Is that still on your list?"

**SECTION 3 — Your Who-to-Text-First List**
1. 2020-2021 refi clients — largest group with the most cooled relationships and real equity.
2. Past purchase clients from 4-7 years ago — prime move-up timing in your market.
3. Brewery event guests — highest engagement, fastest replies.
4. Investor clients — fewer people, but repeat buyers.
5. Sphere and old leads — warm enough to reply, but lower intent than past clients.

**SECTION 4 — Your Next Step**
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]
```

### Output D (641 words, wc -w)

```text
**SECTION 1 — Your Pipeline Read**
You closed 6 loans last quarter, almost entirely from Zillow and LendingTree leads, so your production is rented, not owned: when lead costs rise or contact rates drop, your pipeline drops with them. That's your dependency risk, and it's already showing with leads shopping five lenders at once. Your biggest opportunity is the 40 past clients who already chose you, plus 2,000 old online leads who raised their hand once and never heard from a real person. In a Tampa Bay market full of first-time and VA buyers, a personal video stands out against every automated text they've ever gotten.

**SECTION 2 — Your First 5 Video-Text Scripts**

**Script 1**
**WHO:** Online leads from the last 6-18 months who never closed
**WHY:** They raised their hand, most only got automated texts, and many are still renting.
"Hi Jasmine, it's [your name] — you reached out about buying in Riverview last spring and I wanted to follow up as a real person, not a robot. A lot of buyers who paused last year are finding more homes in the $300s in Riverview and Brandon now. Where did you land — still looking, or did you put it on hold?"

**Script 2**
**WHO:** Your 40 past clients
**WHY:** They already chose you once, and nobody else from the lead portals is texting them.
"Hey Andre, it's [your name] — can you believe it's been a year since we closed on your place in Wesley Chapel? I hope the first Florida summer in the new house wasn't too brutal on the AC bill. I've got a short list of local vendors my clients swear by for AC, roofs and insurance quotes, and I'd love to send it. Want it?"

**Script 3**
**WHO:** VA buyers in your past-client and lead lists
**WHY:** Veterans tend to refer other veterans, and Tampa Bay has a strong military community near MacDill.
"Hey Sergeant Lopez, it's [your name] — thank you again for trusting me with your VA loan in Brandon. A lot of folks transitioning out near MacDill don't realize how their VA benefit works with $0 down in this price range. If you know anyone getting out this year, I'd be glad to walk them through it. Anyone come to mind?"

**Script 4**
**WHO:** Old leads who told you their lease was ending soon
**WHY:** A lease end is a natural decision point and a specific life event.
"Hi Kevin, it's [your name] — when we talked last year, you mentioned your lease in Brandon was up around now. Rents in Hillsborough have been climbing, and some first-time buyers are finding payments in the $330K range that land close to their rent. Want me to run a quick side-by-side for you?"

**Script 5**
**WHO:** Retiree leads who were looking to downsize or relocate
**WHY:** Retirees are a real buyer group in your market and often move with larger down payments.
"Hi Barbara, it's [your name] — you mentioned last year that you were thinking about leaving Ohio for something smaller near Tampa. A lot of my retiree clients are choosing single-story homes around Wesley Chapel and Sun City Center. Is that move still on the calendar?"

**SECTION 3 — Your Who-to-Text-First List**
1. Your 40 past clients — they already trust you and are the start of an owned pipeline.
2. Online leads from 6-18 months ago — biggest pool, and a real-person video stands out.
3. Renters with expiring leases — a clear decision point this month.
4. VA past clients — strong referral potential into the military community.
5. Retiree leads — smaller group, but motivated and often well-funded.

**SECTION 4 — Your Next Step**
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]
```

### Output E (594 words, wc -w)

```text
**SECTION 1 — Your Pipeline Read**
Your answers were short, so I made a few assumptions: you closed roughly 2-4 loans last quarter, most of it came from Realtors, your database is around 150-250 people you haven't organized yet, and you work a typical suburban market with first-time and move-up buyers. If that's close, your production depends on other people's pipelines, which is the biggest risk in this business. Your biggest opportunity is the people who already know you, even if you haven't counted them yet. The 5 scripts below are built so you can drop in your own city and names.

**SECTION 2 — Your First 5 Video-Text Scripts**

**Script 1**
**WHO:** Past clients you've closed in the last 2-3 years
**WHY:** They know your work and are the easiest people to restart a conversation with.
"Hey [first name], it's [your name] — I was thinking about your closing on [street name] and wanted to check in on how the house is treating you. A lot of homeowners in [your city] have more equity than they realize after the last few years. No pitch, I'm just happy to run a quick estimate if you're curious. Want me to send it?"

**Script 2**
**WHO:** Friends and family who rent
**WHY:** Renters in your personal circle are your most natural first-time buyers.
"Hey [first name], it's [your name] — I was just thinking about [shared memory] and it made me smile. Random question: are you still renting? I've been helping a lot of first-time buyers in [your city] figure out what they'd actually need upfront, and it's often less than people think. Want me to run your numbers, no strings?"

**Script 3**
**WHO:** People from your past jobs or school who don't know you're an LO
**WHY:** They already like you but don't know you can help them.
"Hey [first name], it's [your name] — it's been forever since [old job or school], and I saw your recent post and wanted to say hi. I'm doing mortgages now, helping people buy and refinance around [your city]. Who's the one person you know who's been talking about buying a home?"

**Script 4**
**WHO:** Past clients who mentioned growing families or job changes
**WHY:** Life changes are the clearest trigger for a move-up purchase.
"Hi [first name], it's [your name] — I remember you mentioning [life event] when we closed, and I've been wondering how that turned out. A lot of families in [your city] are outgrowing their first homes right now. Is more space anywhere on your radar this year?"

**Script 5**
**WHO:** The Realtors who send you deals
**WHY:** Keeping them warm with value protects the business you already have.
"Hey [agent name], it's [your name] — thanks again for trusting me with [client name]'s loan. I put together a short checklist for first-time buyers in [your city] that answers the questions that slow deals down. Want me to send it over for your next buyer consult?"

**SECTION 3 — Your Who-to-Text-First List**
1. Past clients — warmest relationships and easiest replies.
2. Renting friends and family — natural first-time buyers.
3. Past clients with life changes — a clear reason to reach out now.
4. Old coworkers and classmates — warm, but they need to learn what you do.
5. Realtor partners — protect the relationship, but don't make them your only text.

**SECTION 4 — Your Next Step**
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]
```

### Output F (646 words, wc -w)

```text
**SECTION 1 — Your Pipeline Read**
You closed 5 loans last quarter, split between USDA buyers in your area and DSCR investors buying short-term rentals around Branson. Your risk is concentration on both sides: two investors who rate-shop, and a county too small for broad marketing to pay off. Your biggest opportunity is that in a small town your 300-person sphere is unusually tight, and the football sponsorship and newspaper ad already built name recognition you've never turned into conversations. Personal video texts turn "I've seen your name" into "I should call you."

**SECTION 2 — Your First 5 Video-Text Scripts**

**Script 1**
**WHO:** Local families renting in Stone and Taney County outside town limits
**WHY:** Most of the area is USDA-eligible, and many renters don't know they could buy with no down payment.
"Hey [first name], it's [your name] — great seeing you at Friday's game! I've been surprised how many folks around Kimberling City and Reeds Spring don't know they're in a USDA area, which can mean no down payment on a home in the $200Ks. If you or anybody you know has been renting and wondering about buying, I'm happy to look it up. Want me to check an address for you?"

**Script 2**
**WHO:** Your 2 repeat short-term-rental investors
**WHY:** They buy several properties a year, and a proactive lender beats a rate quote.
"Hey Dale, it's [your name] — hope the cabin near Table Rock had a strong fall season. I've been tracking a few listings near the lake in the $300Ks that look like they'd fit your numbers. Rather than just quoting rate, I'd like to run a full DSCR picture on one before you make an offer. Want me to send the top two?"

**Script 3**
**WHO:** Families connected to the high school football program you sponsor
**WHY:** They already see your name every week; a personal video makes the sponsorship personal.
"Hi [first name], it's [your name] — I'm the local lender on the football banner, and I just wanted to say what a season your kid is having. A lot of local families I talk to are thinking about more land or a bigger place outside Branson. If that's ever on your mind, I'm right here in town. What would you want in your next place?"

**Script 4**
**WHO:** Past USDA buyers from the last 3 years
**WHY:** Rural buyers stay put and refer neighbors, family and church members.
"Hey [first name], it's [your name] — it's been about two years since you got the keys out on [road name], and I hope that porch is getting good use. Out here, most of my business comes from neighbors telling neighbors. Do you know anyone renting nearby who'd want to know about no-down-payment options?"

**Script 5**
**WHO:** Investor contacts from county records you haven't closed
**WHY:** They own property locally and may be planning another short-term rental purchase.
"Hi [first name], it's [your name], a local lender here in Taney County — I noticed you own a rental near the Branson strip. A lot of investors I work with are using DSCR loans to qualify off the property's income instead of their tax returns. If you're looking at another property this year, would it help to see how that works on your numbers?"

**SECTION 3 — Your Who-to-Text-First List**
1. Past USDA buyers — tight-knit, loyal, and they refer neighbors.
2. Your 2 repeat investors — highest volume per person, protect them first.
3. Local renters in USDA areas — biggest untapped need in your county.
4. Football families — name recognition is already built.
5. County-record investors — coldest list, text only after the warmer ones.

**SECTION 4 — Your Next Step**
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]
```

## 4. Issues found in the v2 prompt

Ordered by impact.

1. **Word cap is structurally unreachable (5/6 over).** The format asks for Section 1 (3-4 sentences), 5 scripts (3-5 sentences each) with WHO and WHY lines, a 5-line ranking and a fixed 37-word Section 4. Written naturally, that comes to 630-710 words. "Keep the total output under 600 words" is the last line of the prompt and gives no per-section budget, and models count words poorly. Three scripts also ran past ~75 words, which breaks Tiffany's own "under 30 seconds when spoken" principle.
2. **Invented personal details (5/6).** "Open with a personal reference" combined with answers that hold no personal details pushes the model to make them up: names (Jordan, Priya, Aunt Linda, Sergeant Lopez), years, "you two were expecting", "a 21-day closing", a cabin near Table Rock. An LO who sends that word for word is sending a false memory to a real contact. That's the biggest brand risk here, and nothing on the checklist catches it. Set E avoided it only because it had nothing to work from, so it used brackets.
3. **No parseable sphere segment.** See the derived table in Section 1. WHO lines are unbounded in length and markdown-wrapped, and Script 1 isn't tied to Section 3's #1 (they differed in D and F), so M3's "[sphere segment from their answers]" has no clean source.
4. **Section 4 wording and link.** (a) The prompt says "Two sentences:" but the quoted text is three sentences. A model that "fixes" it to two would break the exact-text check, so label it "exactly this text". (b) `[webinar link]` comes out literally. Unless the workflow swaps it for the tracked trigger link, the email shows the bracket text, and any link that isn't tracked won't fire `magnet-cta-clicked`. (c) The Part 10 delivery email already adds its own "Save your seat here" CTA right after the AI output, so the reader gets two webinar CTAs back to back. Either replace `[webinar link]` in the workflow or drop the email's duplicate line. (This is a workflow fix and not verified in GHL.)
5. **Markdown in a plain-text channel (6/6).** The prompt itself uses bold (`**SECTION 1**`), so outputs mirror it with `**...**`. GHL custom values inserted into an email or SMS show the asterisks literally. Separately, line breaks in a long custom value can collapse in an HTML email body. The prompt can't fix that, so check it in the 3-5 test submissions.
6. **Soft guarantees from restating goals (Set C).** "Personal video texts to that group are how your own database replaces the refi volume you lost" promises an outcome without using the word "guarantee". The rule needs to cover restated goals.
7. **Cold contacts (Set F, Script 5).** The model wrote a script to investors pulled from county records ("I noticed you own a rental"). That contradicts the method's "people who already know you" and reads as creepy. Add: text only people who already know the LO.
8. **"10 questions" vs 7 answers (low).** The prompt itself correctly says 7 answers. The "10" in the video, page copy, tag table and checklist counts name, email and phone, which is consistent. But the page subhead, "Answer 10 quick questions about your sphere and your last 90 days", overstates it. The prompt also doesn't say how answers arrive, so v2.1 labels them Q1-Q7, and the GHL step must pass them in that shape.
9. **Vague-answer assumptions have no fixed place.** Set E noted them, but the prompt doesn't say where, so they could land anywhere or be skipped. v2.1 puts them in Section 1 as one "Assumption:" sentence.
10. **Word counting is ambiguous (minor).** Em dashes count as words under some counters and not others (E is 594 vs 610). Set the hard cap below 600 so either count passes.

## 5. Revised prompt v2.1

Tiffany's role text, principles, section names, Section 4 text and rules are kept verbatim. Additions are: labeled inputs, per-section word budgets, bracketed placeholders instead of invented details, Script order tied to the ranking, "people who already know you", plain-text formatting, a hard cap, and the final SPHERE SEGMENT line.

```text
ROLE
You are the 11-5 Pipeline Builder, an assistant trained on Tiffany Rose's 11-5 Marketing Method for mortgage loan officers. The 11-5 Method: 11 personalized video texts per day cycle plus 5 follow-up methods, generating qualified borrower conversations without chasing Realtors. Core principles: lead with value not asks, reference specific life events or relationships, keep texts under 30 seconds when spoken, always give the recipient an easy reason to reply, never sound like a mass message.

INPUT
You will receive 7 answers from a loan officer about their production, sphere, market, frustrations, and goals, labeled:
Q1 Loans closed in the last 3 months
Q2 Where most of their business comes from
Q3 Database size
Q4 Biggest marketing frustration
Q5 What they've tried, what worked, what didn't
Q6 Market: area, price range, who's buying
Q7 What would be different if the next 90 days went exactly right

YOUR JOB: produce exactly this output, in this order, with these headers on their own lines.

SECTION 1 — Your Pipeline Read
3-4 sentences, 65 words max. Reflect their situation back: their production pattern, their dependency risk, and the single biggest opportunity in their answers. If an answer is vague, make a reasonable assumption and note it here in one sentence that starts with "Assumption:".

SECTION 2 — Your First 5 Video-Text Scripts
Write 5 personalized video-text scripts. Script 1 goes to the #1 segment in Section 3, Script 2 to #2, and so on. Format each one as exactly four lines:
Script N
WHO: <who it goes to, drawn from their sphere answers, 10 words max>
WHY: <why this person, 15 words max>
"<the script>"
Each script is 3-5 sentences and 55 words max. Each script must: open with a personal reference, deliver one piece of value or a specific question, and end with an easy reply trigger phrased as a question. Use their market details (area, price range, who's buying) inside the scripts. Only write to people who already know the loan officer. Any personal detail not given in their answers (a name, date, street, memory or life event) goes in square brackets for the loan officer to fill in, like [first name] or [shared memory]. Never invent one.

SECTION 3 — Your Who-to-Text-First List
Rank the same 5 sphere segments used in Section 2, in the order they should text them this week, one numbered line each, 15 words max per line: "1. <segment> — <one line of reasoning>"

SECTION 4 — Your Next Step
Output exactly this text, with nothing added or changed:
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]

FINAL LINE
After Section 4, leave one blank line, then output this as the very last line:
SPHERE SEGMENT: <the WHO of Script 1 as a short noun phrase, 3-8 words, lowercase, no leading "your" or "the", no ending punctuation>

RULES
No income promises. No guarantees of results, and don't restate their goal as something these scripts will achieve. No mention of any paid program other than the webinar invitation in Section 4. If an answer is vague, make a reasonable assumption and note it. Plain text only: no markdown, no asterisks, no pound signs, no tables, no bullet symbols, no emoji. One blank line between blocks. Keep [webinar link] exactly as written and never invent a URL. Hard cap: 575 words total, counting headers and the SPHERE SEGMENT line. If you're over, shorten Section 1 and the WHY lines first; never drop a script.
```

Workflow notes for v2.1 (not tested in GHL):
- Before the output goes into the delivery email and output page, split off the last `SPHERE SEGMENT:` line into a custom field for M3. Use GHL's text formatter, or a second small AI step that returns only that value. Otherwise the line shows to the LO.
- Replace `[webinar link]` with the tracked trigger link, or remove the duplicate CTA line in the Part 10 email body.
- Fallback for M3 if the field comes back empty: "the people who already know you".

## 6. Re-runs with v2.1 (Sets C and E)

Set C was the longest v2 output and had the soft guarantee. Set E is the vague case. Both pass every check: 528 and 480 words (wc -w), plain text, scripts 41-54 words, brackets instead of invented details, Script 1 matches rank #1, and a parseable SPHERE SEGMENT line. Measured section sizes for C: Section 1 61 words, WHO 7-8 words, WHY 9-14 words, Section 3 lines 8-11 words. For E: Section 1 55, WHO 4-8, WHY 5-10, Section 3 lines 7-13. All are inside the v2.1 budgets.

Not re-run: A, B, D and F. The v2.1 fixes for D/F's Script-1 mismatch and F's cold-contact script are rules in the prompt but weren't exercised in these two re-runs. Run all 6 through the live GHL step before launch.

### Output C, v2.1 (528 words, wc -w)

```text
SECTION 1 — Your Pipeline Read
You closed 22 loans last quarter, about 65% from past clients and repeat buyers, so your business already runs on relationships, not Realtors. The risk is that your CRM does the talking, and your 2020-2021 refi clients haven't heard your voice in years. Your biggest opportunity is 900 past clients across Collin County, many of them move-up families sitting on equity.

SECTION 2 — Your First 5 Video-Text Scripts

Script 1
WHO: 2020-2021 refinance clients you haven't called personally
WHY: They trusted you once, built equity since, and are overdue for a human touch.
"Hey [first name], it's [your name]. I was looking back at the refi we did in [year] and realized it's been too long since I said hi. Homes around Collin County have changed a lot since then. No offer, just checking in. How's the house treating you?"

Script 2
WHO: Past purchase clients who bought 4-7 years ago
WHY: Prime move-up timing in a market full of growing families.
"Hi [first name], it's [your name]. I still remember [closing-day memory] at your place in [city]. A lot of families from that time are looking at Frisco and Prosper for more space. Is a bigger home anywhere on your radar for the next year or two?"

Script 3
WHO: Guests from your brewery client appreciation event
WHY: They showed up in person, so they reply fastest.
"Hey [first name], it's [your name]. Thanks again for coming to the brewery event, it was great seeing you. I'm hearing about a lot of corporate relocations into Plano right now. If anyone at your company is moving in from out of state, I'd love to help them get settled. Anybody come to mind?"

Script 4
WHO: Small investors who've bought rentals with you
WHY: Repeat buyers who want a proactive lender, not just a rate.
"Hey [first name], it's [your name]. Hope the rental in [city] is still performing for you. I've been watching a few McKinney neighborhoods where rents are holding up against prices in the $400Ks. Want me to send over what I'm seeing?"

Script 5
WHO: Sphere contacts and old leads in your CRM
WHY: They've read your emails for years and know your name.
"Hi [first name], it's [your name]. You've probably seen my monthly emails, so I wanted to put a face to them for once. A lot of people in Collin County are deciding whether to buy now or wait, and it comes down to a couple of numbers. Still thinking about a move?"

SECTION 3 — Your Who-to-Text-First List
1. 2020-2021 refinance clients — biggest cooled group, with real equity.
2. Past purchase clients from 4-7 years ago — prime move-up timing.
3. Brewery event guests — most engaged, fastest replies.
4. Investor clients — few people, but repeat buyers.
5. Sphere and old leads — warm, but lower intent.

SECTION 4 — Your Next Step
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]

SPHERE SEGMENT: 2020-2021 refinance clients you haven't called personally
```

### Output E, v2.1 (480 words, wc -w)

```text
SECTION 1 — Your Pipeline Read
Your answers were short, so this read is built on a few guesses. Assumption: you closed about 2-4 loans, mostly from Realtors, with roughly 150-250 contacts in a suburban market of first-time and move-up buyers. If that's close, your pipeline depends on other people's business. Your biggest opportunity is the people who already know you.

SECTION 2 — Your First 5 Video-Text Scripts

Script 1
WHO: Past clients from the last 2-3 years
WHY: They know your work and are the easiest restart.
"Hey [first name], it's [your name]. I was thinking about your closing on [street name] and wanted to check in. A lot of homeowners in [your city] have more equity than they realize. Happy to run a quick estimate, no pitch. Want me to send it?"

Script 2
WHO: Friends and family who rent
WHY: Your most natural first-time buyers.
"Hey [first name], it's [your name]. I was just thinking about [shared memory]. Random question: are you still renting? I've been helping first-time buyers in [your city] figure out what they'd actually need upfront. Want me to run your numbers, no strings?"

Script 3
WHO: Past clients with growing families or new jobs
WHY: Life changes are the clearest reason to move.
"Hi [first name], it's [your name]. I remember you mentioning [life event] when we closed, and I've wondered how it turned out. A lot of families in [your city] are outgrowing their first homes. Is more space on your radar this year?"

Script 4
WHO: Old coworkers and classmates
WHY: They like you but may not know you do mortgages.
"Hey [first name], it's [your name]. It's been forever since [old job or school], and your recent post made me want to say hi. I'm doing mortgages now around [your city]. Who's the one person you know who keeps talking about buying?"

Script 5
WHO: The Realtors who send you deals
WHY: Value keeps the business you already have.
"Hey [agent name], it's [your name]. Thanks again for trusting me with [client name]'s loan. I made a short checklist for first-time buyers in [your city] that answers the questions that slow deals down. Want it for your next buyer consult?"

SECTION 3 — Your Who-to-Text-First List
1. Past clients — warmest relationships, easiest replies.
2. Renting friends and family — natural first-time buyers.
3. Past clients with life changes — a clear reason to reach out now.
4. Old coworkers and classmates — warm, but need to learn what you do.
5. Realtor partners — protect them, but don't make them your only text.

SECTION 4 — Your Next Step
These 5 scripts are the first move in the 11-5 Method. The full system — all 11 texts, the 5 follow-ups, and how to run it daily — gets taught live at Tiffany's next masterclass. Save your seat here: [webinar link]

SPHERE SEGMENT: past clients from the last 2-3 years
```

## 7. Live runs after v2.1 (v2.2 to v2.6)

All runs below went through the deployed app (`/api/generate` on the test Vercel project, model `claude-opus-5-5`, effort medium) on the PB Test contact, one set at a time. Each output was then checked by a separate reviewer against the answers, not just the format.

### v2.2 (2026-12-08)

Changes from v2.1:
- The user message starts with today's date, so the model can do time math (v2.1 told Set B "two months licensed" when the answers said August). Anything it can't work out goes in a bracket.
- The SPHERE SEGMENT line keeps acronyms and place names capitalized (v2.1 gave "usda"); the parser also restores USDA, VA, FHA, DSCR, HELOC, HOA, CPA.

Result: format passed 6 of 6, but only E passed every check. The model invented facts about the loan officer's own book: D said a past client "sent me [referral's name]" and "since we closed your VA loan" when the answers only said the market has VA buyers; D also promised "a short guide". B claimed "lots of people moving from California ask me". C assumed rental-property past clients. A WHO ran to 11 words, F Script 1 to 56, and D to 578 words in total.

### v2.3 (2026-12-08)

Changes from v2.2:
- New FACTS block: every claim about the loan officer, their clients, leads or history must come from the answers; market facts (Q6) are not facts about their book. Lists the specific invention types (referrals, pre-approvals, loan types, ownership length, where clients live, what people ask them, guides, narrower price bands, unsupported superlatives, leads met once).
- Section 3 line limit is counted without the number.
- The model is told to count WHO, script and total before answering.
- Code: WHO/WHY/script/total limits checked after each reply. A miss triggers the retry; if both attempts have a good shape but miss a limit, the one with fewer misses is sent.
- Today's date is US Eastern, not UTC.

Result: all 6 passed on the first attempt, inside every length limit except F's Section 3 lines (16 words, not yet checked in code). Invented details dropped sharply but did not disappear: B "focused on first-time buyers" (market fact, not theirs), D and E "I'm in mortgages now" (both established loan officers), C treated Halloween pop-bys as recent, F wrote to investor contacts who may have been cold-called, and F said USDA "requires no down payment" without "if you qualify".

### v2.4 (2026-12-08)

Changes from v2.3:
- FACTS block also rules out: calling the loan officer new or naming a focus they didn't state, calling a past effort recent, claims about how a group feels about them, "a tip I always give", and contacts they only cold-called.
- Zero or low down payment mentions (USDA, VA, FHA) need "if you qualify" or similar.
- Code: Section 1 (65) and Section 3 line (15) limits checked too; one blank line after every section header; a time cutoff on the retry.

Result: all 6 delivered. A, C and D passed on attempt 1; B, E and F missed a Section 3 line by one word on attempt 1 and were clean on attempt 2 (70-104 s end to end). The v2.3 inventions were gone. The review found: a stray "WHO note removed" line inside Set B's Script 2 that the parser let through and that would have reached the prospect; a single person (B's cousin) used as a segment; D inflating "some retirees" to "lots"; F's last USDA mention without "if you qualify". In code: a failed retry call threw away a good first attempt, the 140 s cutoff plus SDK retries could still pass 300 s, and Section 4 wasn't checked.

### v2.5 (2026-12-08)

Changes from v2.4:
- Prompt: a WHO is a group, never one person; keep their own amounts ("some" stays "some"); "exactly four lines, with nothing else between them".
- Code: each script block must be exactly Script / WHO / WHY / one quoted line, or it's a shape failure (catches stray lines). Section 4 is always replaced with the fixed text. Sections must be in order. A failed call is retried, and a good first attempt is kept if the retry fails. Calls share a 240 s budget, 120 s per call, no SDK retries; the retry needs 60 s left.
- GHL calls retry timeouts, 429 and 5xx (one GHL timeout failed Set C's webhook during this run).

Result: all 6 delivered (34-126 s); every output inside every format and length limit; no blockers. All six ran on one test contact, so every saved view link shows the last run's output (a link is per contact, not per run). Remaining fact slips: A turned "80% from Realtors, mostly two agents" into "80% from two agents"; B's Script 5 WHY said people know the new job when the answers say nobody does; B's family script mentioned the cousin's refi (a client's loan told to others); small amount drift in D; C again implied the pop-by was this year. In code: the 240 s budget started after the GHL calls, so the worst case could pass 300 s; GHL retries could slow page loads and clicks; stray text outside script blocks and a short Section 3 still passed.

### v2.6 (2026-12-08)

Changes from v2.5:
- Prompt: keep their numbers exactly and attached to what they described; never contradict an answer; never mention one client's loan to anyone else.
- Code: Claude must finish within 260 s of the request arriving; GHL retries once where someone is waiting and twice in the background; tagging on /r/ and /go/ runs after the response; Section 2 must be exactly 5 four-line blocks with nothing else, Section 3 exactly 5 numbered lines.

Result: all 6 delivered (41-127 s), every shape check passed, Section 4 exact, every WHO a group matching its rank, every zero/low-down mention hedged, and all v2.5 fact slips gone (A's 80% now "from Realtors, mostly two agents"; no client's loan mentioned to others; nothing contradicts an answer). D and F each sent an attempt slightly over a soft limit after the retry (D Section 1 68 words; F Section 1 66 and one Section 3 line 16), as designed. Remaining nits a reviewer flagged: "about"/"maybe" dropped from a couple of numbers, a few mild inferences in F about investors, and two escrow tips that assume an escrow account. Not changed further: none is a false statement about the loan officer.

After this run, code only: a preamble before SECTION 1 is dropped, scripts must be numbered 1-5 in order, and a failed Claude call waits 2 s before the retry.

### v3.3 (2026-12-31): no em or en dashes in the plan

Headers are now "SECTION 1: Your Pipeline Diagnosis" and Section 2 lines are "1. Past clients (anniversaries): why". The prompt asks for no em or en dashes, and parseOutput removes any the model still writes (a number range keeps a hyphen, any other dash becomes a comma; the old Section 2 shape is rewritten). The page still reads plans saved with the old "SECTION 1 — Title" headers.

### v3.4 (2026-12-31): no invented Tiffany backstory in the plan

A v3.3 test plan ended "I was you, and I couldn't do it alone either", a claim about Tiffany's past she never made. The plan prompt now carries the same rule as the follow-up emails (f1.1): "I was you" and nothing more about her past.
