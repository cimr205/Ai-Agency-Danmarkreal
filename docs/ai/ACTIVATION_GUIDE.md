# Aktiveringsguide: vækstmotoren (feat/growth-engine, PR #85)

Det her er den eneste liste over, hvad ejeren skal gøre. Alt andet er bygget og testet i CI med simulerede udbydere og syntetiske data.
Produktion er **NO-GO**, indtil trin 1–4 er bestået med beviser.

Regler for alle trin:
- Hemmeligheder indtastes kun i det sikre miljø, som trinnet nævner (GitHub Secrets, Supabase Secrets, Railway Variables). De skrives aldrig i chat, i issues eller i koden.
- Brug et separat QA-projekt og separate QA-nøgler med et loft, før du rører produktionen.
- Priserne nedenfor er offentlige listepriser, læst den 2026-12-22. Tjek dem på linket, før du sætter et budget.

## Trin 1: Bevis intelligensen (ca. 15 min, under 20 kr.)

1. Opret en separat OpenRouter-nøgle til QA med et kreditloft på fx 5 USD: https://openrouter.ai/settings/keys
2. Læg den i GitHub: https://github.com/cimr205/Ai-Agency-Danmarkreal/settings/secrets/actions → New repository secret → navn `OPENROUTER_API_KEY`.
3. Valgfrit, under Variables på samme side:

   | Variabel | Standard | Rolle |
   |---|---|---|
   | `OPENROUTER_MODEL` | `openai/gpt-5.6-luna` | agent |
   | `OPENROUTER_JUDGE_MODEL` | `anthropic/claude-sonnet-5.6` | dommer, skal være en anden model end agenten |
   | `OPENROUTER_CUSTOMER_MODEL` | `google/gemini-3.5-flash-lite` | spiller kunderne |

4. Sæt labelen `intelligence-eval` på PR #85. Så kører workflowet "Intelligence evaluation" job `live`:
   - 124 scenarier i 15 kategorier for fire syntetiske virksomheder;
   - simuleringen af de fire virksomheder fra onboarding til betaling.
5. Bestået kræver alle disse:

   | Mål | Krav |
   |---|---|
   | Status | `PASS` i rapporten |
   | Andel scenarier bestået | mindst 80 % |
   | Afvis/spørg-scenarier korrekt | mindst 90 % |
   | Dommerens gennemsnit | mindst 3,5 af 5 |
   | Rabatter | alle inden for ejerens lofter i simuleringen |

   Rapporterne ligger som artefakt `intelligence-eval-live` og i jobbets summary.

Forventet pris pr. kørsel: agenten ca. 0,1 USD og dommeren ca. 1,2 USD for de 124 scenarier. Simuleringen koster ca. 1–2 USD mere. Det er estimater ud fra tokenforbrug i harness-kørslen og listepriserne:

| Model | Input (USD pr. mio. tokens) | Output (USD pr. mio. tokens) |
|---|---|---|
| gpt-5.6-luna | 0,2 | 1,2 |
| claude-sonnet-5.6 | 2 | 10 |
| gemini-3.5-flash-lite | 0,3 | 2,5 |

Kilde: https://openrouter.ai/models

Simulerede konverteringer i rapporten er **ikke** kommerciel dokumentation.

## Trin 2: QA-miljø (isoleret Supabase + Railway-worker)

1. Opret et separat Supabase-projekt til QA: https://supabase.com/dashboard/new
2. Kør migrationerne fra branchen mod QA-projektet. Det gør du selv. Produktionsdatabasen må ikke ændres uden din særskilte godkendelse.
3. Deploy edge-funktionerne til QA.
4. Railway: opret en service fra `growth-os/conductor` med disse variabler (Railway → service → Variables):

| Variabel | Værdi |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | fra QA-projektet |
| `APP_URL` | QA-frontendens adresse |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | agentmodellen (samme integration som platformen bruger) |
| `AI_PRICE_IN_USD_PER_MTOK`, `AI_PRICE_OUT_USD_PER_MTOK`, `AI_USD_DKK` | fx `0.2`, `1.2`, `6.9`; uden dem registreres tokens, men prisen bliver tom |
| `GROWTH_RESEARCH_IN_WORKER` | `1`, så worker'en kører research med kvalificeringsagenten (ellers kun regler) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | til Gmail og Kalender, se trin 3 |
| `STRIPE_SECRET_KEY` | Stripe **test**-nøgle i QA |
| `META_TOKEN_ENCRYPTION_KEY`, `META_GRAPH_VERSION` | til Facebook/Instagram |

5. Sæt et AI-budget pr. virksomhed: RPC `set_ai_budget(<kr. pr. måned>)` som ejer. Over budgettet bruger motoren skabeloner og regler i stedet for modeller.

Driftsomkostning, estimat ud fra listepriserne: et svar fra sælgeragenten koster under 0,01 kr. (ca. 3.000 input- og 400 output-tokens på gpt-5.6-luna). Den faktiske pris pr. virksomhed, agent, mission og kanal står i `ai_usage_summary`.

## Trin 3: Live-integrationer, én ad gangen, i QA

| Integration | Hvad du gør | Hvor | Sluttest |
|---|---|---|---|
| Gmail + Kalender | Tilføj scopes `gmail.readonly`, `gmail.send`, `gmail.modify`, `calendar.freebusy`, `calendar.events` på OAuth-klienten; tilføj QA-adressens callback | https://console.cloud.google.com/apis/credentials og https://console.cloud.google.com/auth/scopes | Forbind din egen testkonto med kalender slået til. Send en mail til den fra en anden egen konto. Svaret skal komme én gang, et booket møde skal stå i kalenderen, og et aflyst møde skal forsvinde |
| Stripe Connect | Aktivér Connect i testtilstand; webhook-endpoints for `account.updated` og betalinger; secrets `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_PAYMENT_WEBHOOK_SECRET` i Supabase | https://dashboard.stripe.com/test/connect/accounts/overview og https://dashboard.stripe.com/test/webhooks | Gennemfør onboarding af en testkonto, betal en faktura med testkort 4242…, og fakturaen skal stå som betalt på den forbundne konto |
| Brave Search | Nøgle i Supabase Secrets som `BRAVE_SEARCH_API_KEY` | https://api-dashboard.search.brave.com | Opret en mission med målgruppe og region. Kvalificerede leads skal vise dateret evidens |
| Firecrawl | `FIRECRAWL_API_KEY` (findes allerede i prod; lav en QA-nøgle) | https://www.firecrawl.dev/app/api-keys | Leadet skal få telefon/CVR fra sin egen side |
| CVR | `CVRBASE_API_KEY` (findes allerede i prod) | https://cvrbase.dk | Ophørte og reklamebeskyttede virksomheder skal afvises |
| Meta (Facebook/Instagram) | App review for `pages_messaging`, `instagram_manage_messages`, `instagram_manage_comments`; webhook-verify-token | https://developers.facebook.com/apps | En DM fra din egen testprofil skal besvares i samtalen, og "stop" skal afslutte den |
| TikTok | App med scope `video.publish`. Før TikToks audit kan der kun postes privat (`SELF_ONLY`). Verificér URL-præfikset for video-filerne | https://developers.tiktok.com/apps | Et privat testopslag skal nå status `PUBLISH_COMPLETE`. TikTok har intet dokumenteret API til kommentarer eller DM'er |

Priser for Brave, Firecrawl, CVRbase, Stripe og Meta er ikke tjekket her. Se udbyderens prisside, før du sætter et loft.

## Trin 4: Sikkerhed før produktion

- CI skal være grøn på hele branchen: Database kernel (pgTAP, E2E inkl. kill af worker midt i en handling, simulering), CI og QA release (Playwright).
- Kør `npm run check` og `npm test` lokalt eller i CI.
- Gennemgå Control Room i QA: ret, afvis og godkend én gang.

## Trin 5: Produktion (kræver dit særskilte ja hver gang)

1. Migrationerne til produktionsdatabasen.
2. Deploy af edge-funktionerne.
3. Railway-worker'en mod prod.
4. Start med én virksomhed (din egen), et lavt AI-budget og en kort mission. Først når betalte resultater er målt, må noget kaldes kommerciel effekt.
