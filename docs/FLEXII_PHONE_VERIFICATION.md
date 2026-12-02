# Flexii-nummerverificering i Cold Caller (Power Dialer)

Sælgere skal bekræfte adgang til deres eget mobilnummer, før de kan ringe til leads fra CRM'et.
Det sker via AI Agency Danmarks fælles Flexii-nummer med en menneskelig operatør.
Der bruges ingen telefoni-API (Twilio, Telnyx, Vonage, SIP eller SMS-API).

## Flow

1. **Telefon parret.** Sælgeren parrer sin telefon med QR-flowet (`/da/phone-companion`).
2. **Verificér mit nummer.** Under *Opsætning* i Cold Caller indtaster sælgeren sit mobilnummer. Det normaliseres til `+45`.
   Backend opretter en anmodning, som udløber efter 30 minutter. Den er bundet til virksomhed, sælger, parret telefon, nummer og login-session.
   Sælgeren får en sagsreference som `AAD-7K3P`.
3. **Ring til Flexii.** Knappen *Ring til verificering* sender en kommando til telefonen.
   Kommandoen kan kun ringe til det serverkonfigurerede Flexii-nummer. Sælgeren kan også ringe manuelt.
4. **Afventer tilbagekald.** Operatøren finder anmodningen i køen (`/da/admin/phone-verification`).
   Operatøren ringer tilbage fra Flexii til præcis det registrerede nummer og trykker *Ring tilbage og vis kode*.
5. **Indtast kode.** Operatøren læser den sekscifrede kode op. Sælgeren indtaster den i CRM'et i samme login-session.
6. **Nummer verificeret.** Først når koden er korrekt, markerer serveren tilknytningen som verificeret.
   Operatøren kan ikke selv godkende nummeret.

Verificeringen beviser, at sælgeren havde adgang til nummeret på verificeringstidspunktet.
Den dokumenterer ikke, hvem der juridisk ejer abonnementet.

## Sikkerhed

| Krav | Implementering |
|---|---|
| Kryptografisk kode | `crypto.getRandomValues` med rejection sampling (`_shared/phoneVerificationCode.ts`) |
| Kort udløb | Koden gælder 10 minutter, anmodningen 30 minutter |
| Forsøgslimit | 5 forsøg pr. kode, derefter låses anmodningen. Højst 3 koder pr. anmodning |
| Begrænsning af anmodninger | Højst 3 anmodninger pr. sælger pr. 10 minutter og 8 pr. døgn |
| Beskyttelse mod offline-gæt | Databasen gemmer kun `HMAC-SHA256(pepper, request_id:code)`. Pepper findes kun i edge-funktionens miljø |
| Atomisk indløsning | `redeem_phone_verification_code` låser rækken (`FOR UPDATE`). CI kører 10 samtidige forsøg og forventer præcis én succes |
| Sessionsbinding | `session_id` fra JWT gemmes ved oprettelse. Koden afvises fra en anden session |
| Ingen direkte tabeladgang | `phone_number_verifications` har `REVOKE ALL` for `anon`/`authenticated`. Al adgang går via RPC'er |
| Logs | Kode, enhedstoken og fuldt nummer logges ikke |
| Operatørkø | Kræver `system_admin` **og** en række i `phone_verification_operators` |

### Hvad serveren håndhæver ved hvert salgskald

`create_phone_call_command` kræver følgende:

- aktivt medlemskab: `get_user_company_id` og ikke deaktiveret
- en rolle, der må ringe: `owner`, `company_admin`, `manager` eller `employee`
- et lead eller en kunde i egen virksomhed
- en verificeret tilknytning for netop den valgte telefon
- at telefonen er online

Nummeret hentes fra CRM-rækken. Klientens nummer ignoreres.
Et dobbeltklik genbruger den aktive kommando for samme lead.

Relayet (`phone-device-relay`) kontrollerer kommandoen igen (`phone_command_is_authorized`), både før den leveres til telefonen og lige før telefonens dialer åbnes (`open_dialer`).
En gammel kommando kan derfor ikke starte et CRM-opkald, hvis der er sket et af følgende:

- verificeringen er tilbagekaldt
- telefonen er fjernet
- medlemskabet er fjernet

Tilbagekaldelse af telefonen eller verificeringen annullerer også ventende kommandoer.

Mobil-CRM'et (sælgeren bruger CRM'et direkte på telefonen) kalder `authorize_direct_lead_call` med de samme regler.
Andre opkaldsknapper i CRM'et (leadlisten, leaddetaljer og klientheader) sender nu til Cold Caller med `?lead=<id>`.
De åbner ikke længere `tel:` direkte.

## Ærlig opkaldsstatus

Klik, levering til telefonen og åbning af dialeren er separate hændelser:
`queued` → `delivered` → `dialer_opened`.

En web-companion kan ikke se, om kunden svarer. Relayet afviser derfor `ringing` og `connected` fra enheder uden `capabilities.observes_call_state = true`.
UI'et viser kun "Kunden har svaret" ved en `connected`-hændelse fra sådan en enhed. Den findes ikke endnu.
Udfald registreres som manuelle (`power_dialer_calls.outcome_source = 'manual'`).

### Dual-SIM

En webside kan hverken aflæse eller vælge den aktive SIM-linje.
CRM'et viser derfor den verificerede linje maskeret, fx `+45••••50`, både på computeren og på telefonen.
Sælgeren bliver bedt om at vælge den linje, hvis telefonen spørger.
Verificeringen beviser adgang på verificeringstidspunktet, ikke hvilken linje et senere opkald går fra.

## Opsætning (ekstern handling)

1. **Migration** `supabase/migrations/20261202120000_flexii_phone_number_verification.sql`.
   Den er additiv: nye tabeller og kolonner med standardværdier. Eksisterende brugerdata bevares.
   Ventende ældre opkaldskommandoer uden verificering bliver ikke leveret.
   Følg den manuelle procedure for produktion (`db query --file` og `migration repair`). Ingen `db push`.
2. **Edge-funktioner:** deploy den nye `phone-verification` (verify_jwt = true) og den opdaterede `phone-device-relay` (`--no-verify-jwt`, som i dag).
3. **Secret:** `PHONE_VERIFICATION_CODE_PEPPER`, mindst 32 tegn, fx `openssl rand -hex 32`, sat som Supabase-secret.
   Mangler den, svarer funktionen `verification_not_configured`, og der udstedes ingen koder.
4. **Operatør:** tildel operatørrollen til en `system_admin`-bruger:

   ```sql
   insert into public.phone_verification_operators (user_id, note)
   values ('<auth.users.id>', 'Flexii-operatør');
   ```

5. **Flexii-nummer:** gem det på operatørsiden under *Verificeringsnummer*, eller sæt det med SQL:

   ```sql
   insert into public.phone_verification_settings (id, verification_line_e164, line_label)
   values (true, '+45XXXXXXXX', 'Flexii')
   on conflict (id) do update set verification_line_e164 = excluded.verification_line_e164;
   ```

   Indtil nummeret er sat, viser UI'et "Nummerverificering er ikke klar endnu". Nummeret opfindes aldrig.

## Driftsvejledning til den, der tager Flexii-opkaldene

1. Hold `/da/admin/phone-verification` åben, når du har vagt. Køen opdateres hvert 5. sekund.
2. Når en sælger ringer ind på Flexii, så bed om sagsreferencen (`AAD-` + fire tegn). Søg den frem.
   Kontrollér, at virksomhed og sælgernavn passer med det, personen siger.
3. Sig, at du ringer tilbage, og læg på. **Ring aldrig tilbage til det nummer, personen ringede fra, hvis det ikke er det nummer, der står i køen.**
   Ring kun til nummeret i køen, fra Flexii-telefonen.
4. Tryk **Ring tilbage og vis kode** og ring op. Når sælgeren svarer, så læs koden langsomt op, to cifre ad gangen.
5. Sælgeren indtaster koden i CRM'et. Anmodningen forsvinder fra køen, når den er gennemført. Du skal ikke godkende noget.
6. Hvis koden udløber eller bliver forkert, så tryk **Ny kode** (højst 3 pr. anmodning).
7. Ingen svarer: tryk **Luk: intet svar**. Nummer eller person passer ikke: tryk **Luk: passer ikke**. Sælgeren må starte forfra.
8. Del aldrig en kode via SMS, mail, chat eller til et andet nummer. Koden vises kun én gang.

## Accepttest

### 1. "Start fra computeren"

| Trin | Forventet | Status |
|---|---|---|
| Opret testvirksomhed og testsælger (informerede testpersoner, egne testfixtures) | | afventer deploy |
| Par testtelefon via QR | "Telefon parret og online" | afventer deploy |
| Verificér nummer via Flexii (operatør tilbagekalder, kode indtastes) | "Nummer verificeret"; tilstanden består efter genindlæsning | afventer Flexii-nummer og telefon |
| Vælg et **testlead** (testpersonens egen telefon, aldrig et rigtigt lead) og klik "Ring" | Status "Sendt til telefonen" → "Modtaget på telefonen" → "Opkaldsappen er åbnet" | afventer telefon |
| Modtageren ser nummervisning | Det verificerede nummer vises hos modtageren | afventer fysisk test |

### 2. "Tal gennem computeren"

Det eksisterende setup har **ingen lydvej** mellem telefonopkaldet og computeren.
Relayet sender kun en kommando, og telefonen åbner sin egen dialer. Lyden bliver på telefonen.
Der findes ingen WebRTC-, SIP- eller Bluetooth-bro i repoet, kun den eksterne `twilio-server/` og voice-agent-funktionerne, som ikke må bruges her.

Komponent der mangler: en understøttet lydforbindelse mellem telefonens mobilopkald og computerens headset.
Realistiske muligheder uden telefoni-API ligger i styresystemet, uden for appens kontrol:

- iPhone med Mac: Continuity "Opkald fra iPhone"
- Android eller iPhone med Windows: Phone Link / Bluetooth HFP

En native companion-app kunne også selv bygge en lydbro.
Denne test er derfor ikke opfyldt af denne ændring.
