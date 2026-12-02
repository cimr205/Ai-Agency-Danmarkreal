# Flexii-nummerverificering i Cold Caller (automatisk SMS-kode)

Sælgere skal bekræfte adgang til deres eget mobilnummer, før de kan ringe til leads fra CRM'et.
Det sker helt automatisk: en Android-telefon med AI Agency Danmarks Flexii-SIM sender en engangskode som almindelig SMS.
Ingen skal tage telefonen eller læse noget op.
Der bruges ingen telefoni- eller SMS-API (Twilio, Telnyx, Vonage, SIP eller betalt SMS-API). SMS'en går over Flexii-abonnementet.

## Flow

1. **Telefon parret.** Sælgeren parrer sin telefon med QR-flowet (`/da/phone-companion`).
2. **SMS sendt.** Under *Opsætning* i Cold Caller indtaster sælgeren sit mobilnummer (normaliseres til `+45`) og trykker *Send kode*.
   - Edge-funktionen `phone-verification` laver en sekscifret kode og gemmer kun en HMAC af den.
   - SMS-teksten lægges krypteret i en udbakke. Anmodningen er bundet til virksomhed, sælger, parret telefon, nummer og login-session.
3. **Flexii-telefonen sender.** Appen *AAD SMS Gateway* på Flexii-telefonen henter beskeden (long-poll mod `sms-gateway`), sender SMS'en og melder resultatet tilbage.
   Sælgeren ser "SMS sendt", når telefonen har afleveret den til mobilnettet.
4. **Indtast kode.** Sælgeren indtaster koden i CRM'et i samme login-session.
5. **Nummer verificeret.** Først ved korrekt kode markerer serveren tilknytningen som verificeret. Ingen person kan godkende et nummer.

Verificeringen beviser, at sælgeren kunne modtage SMS på nummeret på verificeringstidspunktet.
Den dokumenterer ikke, hvem der juridisk ejer abonnementet.

## Sikkerhed

| Krav | Implementering |
|---|---|
| Kryptografisk kode | `crypto.getRandomValues` med rejection sampling (`_shared/phoneVerificationCode.ts`) |
| Kort udløb | Koden gælder 10 minutter, anmodningen 30 minutter |
| Forsøgslimit | 5 forsøg pr. kode, derefter låses anmodningen. Højst 3 koder pr. anmodning, mindst 60 sekunder mellem dem |
| Begrænsning af anmodninger | Pr. sælger højst 3 pr. 10 minutter og 8 pr. døgn. Pr. nummer højst 5 pr. døgn (mod SMS-bombning) |
| Beskyttelse mod offline-gæt | Databasen gemmer kun `HMAC-SHA256(pepper, request_id:code)`. Pepper findes kun i edge-funktionernes miljø |
| Kode i udbakken | SMS-teksten er AES-GCM-krypteret med en nøgle afledt af pepper. Den slettes, når beskeden er sendt, fejlet, udløbet eller annulleret |
| Atomisk indløsning | `redeem_phone_verification_code` låser rækken. CI kører 10 samtidige forsøg og forventer præcis én succes |
| Sessionsbinding | `session_id` fra JWT gemmes. Koden kan ikke indløses eller gensendes fra en anden session |
| Gateway-adgang | Parring med en engangskode på 10 tegn fra operatørsiden. Enhedstoken gemmes som SHA-256. Gatewayen kan fjernes med det samme |
| Ingen direkte tabeladgang | `phone_number_verifications`, udbakken og gateway-tabellerne har `REVOKE ALL` for `anon`/`authenticated` |
| Logs | Kode, token, SMS-tekst og fuldt nummer logges ikke. Operatørsiden viser kun maskerede numre |
| Operatørside | Kræver `system_admin` **og** en række i `phone_verification_operators` |

### Hvad serveren håndhæver ved hvert salgskald

`create_phone_call_command` kræver følgende:

- aktivt medlemskab
- en rolle, der må ringe: `owner`, `company_admin`, `manager` eller `employee`
- et lead eller en kunde i egen virksomhed
- en verificeret tilknytning for netop den valgte telefon
- at telefonen er online

Nummeret hentes fra CRM-rækken. Et dobbeltklik genbruger den aktive kommando.

Relayet kontrollerer kommandoen igen før levering og lige før dialeren åbnes.
En gammel kommando kan derfor ikke starte et opkald efter tilbagekaldelse, fjernet telefon eller fjernet medlemskab.

Mobil-CRM'et bruger `authorize_direct_lead_call` med de samme regler.
Andre opkaldsknapper i CRM'et sender til Cold Caller (`?lead=<id>`).

## Ærlig opkaldsstatus

Klik, levering og åbning af dialeren er separate hændelser: `queued` → `delivered` → `dialer_opened`.
"Kunden har svaret" vises kun ved en `connected`-hændelse fra en enhed, der kan observere opkaldet. Web-companion kan ikke.
Udfald gemmes som manuelle (`outcome_source = 'manual'`).

### Dual-SIM

En webside kan hverken aflæse eller vælge den aktive SIM-linje.
CRM'et viser den verificerede linje maskeret og beder sælgeren vælge den. Verificeringen gælder tidspunktet for verificering.

## Opsætning (ekstern handling)

1. **Migration** `supabase/migrations/20261202120000_flexii_phone_number_verification.sql`.
   Den er additiv, og eksisterende data bevares. Ventende ældre opkaldskommandoer uden verificering bliver ikke leveret.
   Følg den manuelle procedure for produktion (`db query --file` og `migration repair`). Ingen `db push`.
2. **Edge-funktioner:**
   - `phone-verification` (verify_jwt = true)
   - `sms-gateway` (`--no-verify-jwt`)
   - den opdaterede `phone-device-relay` (`--no-verify-jwt`)
3. **Secret:** `PHONE_VERIFICATION_CODE_PEPPER` (mindst 32 tegn, `openssl rand -hex 32`).
   Hvis den skiftes, bliver koder og beskeder i kø ugyldige, men eksisterende verificeringer består.
4. **Operatør:** tildel en `system_admin`-bruger adgang:

   ```sql
   insert into public.phone_verification_operators (user_id, note)
   values ('<auth.users.id>', 'Flexii SMS-afsender');
   ```

5. **Afsendernummer:** gem Flexii-nummeret på operatørsiden (`/da/admin/phone-verification`).
   Det vises for sælgerne som afsender. Indtil det er sat, siger UI'et, at verificeringen ikke er klar.
6. **Flexii-telefonen:** se næste afsnit.

## Flexii SMS-telefonen

Hardware: én Android-telefon (Android 8 eller nyere) med Flexii-SIM'et.
Telefonen skal stå tændt, på wifi eller mobildata og til opladning. iPhone kan ikke sende SMS automatisk.

1. **Byg appen.** GitHub Actions-workflowet *Android SMS gateway* bygger `aad-sms-gateway-apk`. Det kører på ændringer i `android/sms-gateway/**`, eller manuelt.
   Uden signeringsnøgle signeres appen med en midlertidig nøgle. En ny version kræver så afinstallation og ny parring.
   Stabile opdateringer kræver secrets: `SMS_GATEWAY_KEYSTORE_BASE64`, `SMS_GATEWAY_KEYSTORE_PASSWORD`, `SMS_GATEWAY_KEY_ALIAS` og `SMS_GATEWAY_KEY_PASSWORD`.
2. **Installér** APK'en på telefonen. Tillad installation fra den kilde, du åbner den fra.
3. Åbn appen, og giv lov til at sende SMS og vise notifikationer.
4. På operatørsiden trykker du **Par en telefon**. Indtast koden på 10 tegn i appen, og tryk **Par**.
5. Tryk **Slå batterioptimering fra** i appen. På Samsung/Xiaomi o.l. skal appen også undtages fra "søvn"/"autostart"-begrænsninger.
6. Operatørsiden viser telefonen som *Online*. Den genstarter selv efter genstart af telefonen.

**Driftstjek:**
- Hvis operatørsiden viser *Offline*, så tjek strøm, internet og at notifikationen "AAD SMS Gateway" findes.
- *Fejlet* med `no_service` eller `radio_off` betyder, at SIM'et ikke har dækning.
- Mens telefonen er offline, får sælgerne at vide, at koder ikke kan sendes lige nu.

Flexii-abonnementets vilkår for automatiseret afsendelse skal tjekkes af jer. Mængden er lav: én SMS pr. verificering.

## Accepttest

### 1. "Start fra computeren"

| Trin | Forventet | Status |
|---|---|---|
| Deploy migration, funktioner og secret | | afventer godkendelse |
| Flexii-telefon parret | Operatørsiden: *Online* | afventer Android-telefon og APK-build |
| Testsælger parrer testtelefon via QR | "Telefon parret og online" | afventer |
| Send kode → SMS fra Flexii-nummeret → indtast kode | "Nummer verificeret"; tilstanden består efter genindlæsning | afventer |
| Vælg et **testlead** (informeret testperson, aldrig et rigtigt lead) og klik "Ring" | "Sendt til telefonen" → "Modtaget" → "Opkaldsappen er åbnet" | afventer |
| Modtageren ser nummervisning | Det verificerede nummer vises | afventer fysisk test |

### 2. "Tal gennem computeren"

Det eksisterende setup har ingen lydvej mellem telefonopkaldet og computeren. Lyden bliver på telefonen.
Der mangler en understøttet lydforbindelse mellem mobilopkaldet og computerens headset.
Det kan være Continuity på Mac/iPhone, Phone Link/Bluetooth HFP på Windows eller en native companion-app.
Ændringen her bygger ikke den del.
