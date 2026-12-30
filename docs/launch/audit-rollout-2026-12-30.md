# Udrulning af auditrettelserne (gren fix/audit-2026-12-29)

**Repoet er offentligt. Push eller opret ikke PR, før trin 1-3 er kørt i produktion.**
Hver udrulning til produktion kræver ejerens udtrykkelige ja.

## Haster: før 31.12 kl. 23
Kun `supabase/migrations/20261229200000_invoice_number_copenhagen_year.sql`.
Den kan køres alene og kræver ingen funktionsudrulning.

## Resten, i denne rækkefølge
1. De 15 migrationer `20261230*.sql`. Efter `apply_migration` sættes
   `schema_migrations.version` til filnavnets version.
2. Edge functions (53, fordi delte filer er ændret).
   **Udrul `stripe-payment-webhook` først, før `create-invoice-checkout`:** den gamle
   webhook antager DKK og vil ikke bogføre en betaling i anden valuta. Det gælder også
   `journey-tick`, som selv opretter betalingslinks.

   Fra migrationerne til frontend er udrullet (trin 6), må ingen oprette tilbud eller
   fakturaer i anden valuta end DKK: den gamle frontend viser alt som DKK. Pr. 29.12
   findes der ingen priser i anden valuta i produktion (tjek igen inden udrulning).
   ai-actions ai-email-writer ai-health ai-operating-manager autopilot-agent autopilot-brief chat
   check-subscription composio-integration content-campaign create-checkout create-invoice-checkout
   csv-import-leads deal-coach dinero-sync economic-sync email-track generate-call-script gmail-auth
   gmail-send gmail-sync gmail-watch inbound-form journey-tick lead-ai-recommend lead-call-strategy
   lead-gen-api linkedin-outreach mcp-server meeting-summary meta-ads-ai meta-disconnect
   meta-lead-webhook meta-oauth-callback meta-publish-campaign meta-sync mission-research
   process-campaign-email-jobs redeem-access-code smart-assistant social-compose social-connect
   social-publish social-status-sync stripe-connect-onboarding stripe-payment-webhook
   stripe-subscription-webhook voice-agent-respond voice-agent-status webhook-dispatch
   website-analysis workflow-assistant workflow-runner
3. Straks efter: send en test-webhook. Adresseværnet bruger `Deno.resolveDns`,
   som ikke er prøvet i Supabases runtime. Fejler den, er webhooks og
   hjemmesidelæsning blokeret (de fejler, så de kan prøves igen).
4. Stripe: tilføj events `charge.refunded` og `charge.dispute.created` på begge endpoints.
5. Push, PR, CI. Trinnet "Generated types are current" fejler første gang:
   hent artefakten `generated-database-types` og commit den som
   `src/integrations/supabase/types.ts`.
6. Merge (udruller frontend). Genstart growth-os-conductoren, hvis den kører.

## Ejerbeslutninger (intet af det er ændret automatisk)
- Hvem må registrere betalinger? I dag alle medlemmer med skriveadgang.
- Moms ved udenlandske kunder (reverse charge).
- Skal refusion/indsigelse rette bogføringen automatisk? I dag kun varsel.
- Kampagne-scheduleren er slukket (`CAMPAIGN_EMAIL_DRAIN_ENABLED`).
- Baggrundsjob på GitHub-cron eller pg_cron; `ALERT_*`-kanal; opbevaringstid for logdata.
- Loft og udløb på eksisterende adgangskoder.
- Sæt `AI_PRICE_*`; uden dem tælles AI-kald til en høj skønnet pris mod budgettet.

## Ændret adfærd, man skal kende
- 12 af 20 firmaer har ikke aktiv adgang og mister salgsautomatik og MCP (ingen har kørende forløb).
- Google-kalendere giver ingen ledige tider, før en synkronisering har kørt, og
  kun ejers/admins kalender læses.

## Ikke dækket fuldt
- ARCH-5: motoren læser ikke formularbeskeder fra eksisterende kunder.
- AI-3: streamede svar bogføres uden output-tokens; `website-analysis` har intet firma at bogføre på.
- QA-1: CI typetjekker stadig ikke nogle få funktioner med gamle typefejl.

## Verifikation (lokalt, 29.12)
54 pgTAP-filer (PGlite med efterlignet auth/storage/cron, ikke rigtig Supabase),
232 Deno-tests, 1802 Vitest-tests (34 sprunget over), type-check og build.
Ikke kørt: GitHub CI, browser-tests, samtidighedstests, noget mod produktion.
