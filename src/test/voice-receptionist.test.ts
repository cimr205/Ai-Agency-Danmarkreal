import { describe, expect, it, vi } from 'vitest';
import {
  defaultInboundGreeting, greetingDisclosesAi, openingLine, saysGoodbye, voiceLang, VOICE_PHRASES, wantsHuman, type VoiceLang,
} from '../../supabase/functions/_shared/voicePhrases';
import { escapeXml, hangupTwiml, listenTwiml, rejectTwiml, transferTwiml } from '../../supabase/functions/_shared/voiceTwiml';
import {
  buildCallerMessage, buildSystemPrompt, finishInboundCall, knowledgeLines, messageTexts, parseReply, resolveInboundCall, unsupportedClaim,
} from '../../supabase/functions/_shared/voiceReceptionist';

const LANGS: VoiceLang[] = ['da', 'en', 'de'];
const CALL = '8f000000-0000-4000-8000-0000000000c1';
const COMPANY = '8f000000-0000-4000-8000-0000000000a1';
const SID = `CA${'0'.repeat(31)}1`;

describe('phrases', () => {
  it('has every phrase in all three languages, none shared between them', () => {
    const keys = Object.keys(VOICE_PHRASES.da);
    for (const lang of LANGS) {
      expect(Object.keys(VOICE_PHRASES[lang])).toEqual(keys);
      for (const text of Object.values(VOICE_PHRASES[lang])) expect(text.trim()).not.toBe('');
    }
    for (const key of keys as Array<keyof typeof VOICE_PHRASES.da>) {
      expect(new Set(LANGS.map((l) => VOICE_PHRASES[l][key])).size).toBe(3);
    }
  });
  it('defaults to Danish', () => {
    expect([voiceLang('da'), voiceLang('de'), voiceLang('en'), voiceLang(null), voiceLang('sv')]).toEqual(['da', 'de', 'en', 'da', 'da']);
  });
  it('recognises its own goodbyes', () => {
    for (const l of LANGS) expect(saysGoodbye(VOICE_PHRASES[l].goodbye)).toBe(true);
    expect(saysGoodbye('Hvad er dit navn?')).toBe(false);
  });
  it('hears a request for a human', () => {
    expect(wantsHuman('Kan jeg tale med et menneske?', 'da')).toBe(true);
    expect(wantsHuman('Vil du stille mig om?', 'da')).toBe(true);
    expect(wantsHuman('Jeg vil ikke tale med en robot, jeg vil tale med en medarbejder', 'da')).toBe(true);
    expect(wantsHuman('Can I speak to a real person', 'en')).toBe(true);
    expect(wantsHuman('Ich möchte mit einem Mitarbeiter sprechen', 'de')).toBe(true);
    expect(wantsHuman('Jeg vil ikke tale med en medarbejder', 'da')).toBe(false);
    expect(wantsHuman('Jeg vil gerne have malet mit hus', 'da')).toBe(false);
  });
});

describe('AI disclosure', () => {
  it('opens every call, whatever the greeting says', () => {
    for (const lang of LANGS) {
      for (const greeting of ['', '   ', 'Hej, det er Lars.', defaultInboundGreeting(lang, 'Firma ApS'), VOICE_PHRASES[lang].defaultGreetingOutbound]) {
        expect(openingLine(lang, greeting).startsWith(VOICE_PHRASES[lang].disclosure)).toBe(true);
      }
    }
  });
  it.each([
    ['da', 'Hej, det er en AI-assistent fra os. Har du to minutter til en kort snak?'],
    ['da', 'Goddag. Du taler med Mia, vores AI-receptionist.'],
    ['en', 'Hi, this is an AI assistant calling from us. Do you have two minutes for a quick chat?'],
    ['de', 'Hallo, hier ist ein KI-Assistent von uns. Haben Sie zwei Minuten für ein kurzes Gespräch?'],
  ] as const)('is not repeated when the greeting states it (%s)', (lang, greeting) => {
    expect(openingLine(lang, greeting)).toBe(greeting);
  });
  it.each([
    ['da', 'Hej, det er Lars fra AI Agency Danmark.'],
    ['da', 'Hej, det er Lars. Vi sælger AI-assistenter.'],
    ['da', 'Jeg er ikke en AI-assistent, jeg er Lars.'],
    ['da', 'Troede du, det er en AI-assistent?'],
    ['da', 'Hi, this is an AI assistant.'],
    ['da', 'Hej. Tak fordi du ringer. Vi har travlt. Det er en AI-assistent.'],
    ['en', 'This is Lars, I work with an AI assistant.'],
    ['en', "This isn't an AI assistant."],
    ['de', 'Hier ist Lars, kein KI-Assistent.'],
  ] as const)('is added when the greeting is unclear (%s: %s)', (lang, greeting) => {
    expect(greetingDisclosesAi(greeting, lang)).toBe(false);
    expect(openingLine(lang, greeting)).toBe(`${VOICE_PHRASES[lang].disclosure} ${greeting}`);
  });
});

describe('TwiML', () => {
  const parse = (xml: string) => {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    return doc;
  };
  const nasty = `</Say><Dial>+4512345678</Dial> & "Jensen's" \u0000\u000b`;

  it('escapes markup, quotes and control characters', () => {
    expect(escapeXml(`<a b="c">&'\u0000</a>`)).toBe('&lt;a b=&quot;c&quot;&gt;&amp;&apos;&lt;/a&gt;');
  });
  it('speaks hostile text instead of obeying it', () => {
    const doc = parse(listenTwiml({ text: nasty, reprompt: nasty, goodbye: nasty, actionUrl: 'https://x.test/f?a=1&b="2"', lang: 'da' }));
    expect(doc.querySelector('Dial')).toBeNull();
    expect(doc.querySelector('Say')?.textContent).toContain('</Say><Dial>');
    expect(doc.querySelector('Gather')?.getAttribute('action')).toBe('https://x.test/f?a=1&b="2"');
    parse(hangupTwiml(nasty, 'de'));
    parse(rejectTwiml());
  });
  it('says the opening outside Gather, so it cannot be interrupted', () => {
    const doc = parse(listenTwiml({ text: 'Åbning', reprompt: 'r', goodbye: 'g', actionUrl: 'https://x.test', lang: 'da' }));
    const first = doc.documentElement.firstElementChild!;
    expect([first.tagName, first.textContent, first.getAttribute('language')]).toEqual(['Say', 'Åbning', 'da-DK']);
  });
  it('dials the transfer number and nothing else', () => {
    const doc = parse(transferTwiml({ text: 't', number: '+4570102030', actionUrl: 'https://x.test', lang: 'da' }));
    expect(doc.querySelector('Dial > Number')?.textContent).toBe('+4570102030');
  });
});

describe('tenant resolution', () => {
  const accepted = { status: 'accepted', call_id: CALL, company_id: COMPANY, company_name: 'Firma', language: 'da', greeting: null, duplicate: false };
  const db = (data: unknown, error: unknown = null) => ({ rpc: vi.fn().mockResolvedValue({ data, error }) });
  const params = { To: '+4589000001', From: '+4520304050', CallSid: SID };

  it('uses the called number and ignores tenant hints in the request', async () => {
    const d = db(accepted);
    const r = await resolveInboundCall(d, { ...params, company_id: 'evil', agent_id: 'evil' });
    expect(d.rpc).toHaveBeenCalledWith('start_inbound_voice_call', { _to: '+4589000001', _from: '+4520304050', _call_sid: SID });
    expect(r).toMatchObject({ ok: true, call: { callId: CALL, companyId: COMPANY } });
  });
  it.each(['unknown_number', 'ambiguous_number', 'agent_unavailable', 'no_access', 'sid_conflict'])('refuses %s', async (status) => {
    expect(await resolveInboundCall(db({ status }), params)).toEqual({ ok: false, reason: status });
  });
  it('refuses database errors, empty and incomplete answers', async () => {
    expect((await resolveInboundCall(db(null, { message: 'x' }), params)).ok).toBe(false);
    expect((await resolveInboundCall(db(null), params)).ok).toBe(false);
    expect((await resolveInboundCall(db({ status: 'accepted' }), params)).ok).toBe(false);
  });
  it('refuses a missing number or CallSid without asking the database', async () => {
    const d = db(accepted);
    expect((await resolveInboundCall(d, { ...params, To: '' })).ok).toBe(false);
    expect((await resolveInboundCall(d, { ...params, CallSid: 'x' })).ok).toBe(false);
    expect(d.rpc).not.toHaveBeenCalled();
  });
});

describe('what the agent may say', () => {
  const known = ['Du er receptionist hos Firma.', 'pricing.list: Vask 1.500 kr, moms 25 %', 'operations.opening_hours: Mandag-fredag 8-16'];

  it('lets stated facts through', () => {
    for (const reply of ['En vask koster 1500 kroner.', 'Vi har åbent fra klokken 8 til 16.', 'Vi har åbent 8.00 til 16.00.', 'Hvad er dit navn?', 'Er dit nummer 20 30 40 50?']) {
      expect(unsupportedClaim(reply, known)).toBeNull();
    }
  });
  it('blocks invented prices, times and bookings', () => {
    expect(unsupportedClaim('Det koster 499 kr.', known)).toBe('price');
    expect(unsupportedClaim('Du får 10 % rabat.', known)).toBe('price');
    expect(unsupportedClaim('Det koster fem hundrede kroner.', known)).toBe('price');
    expect(unsupportedClaim('Vi har åbent til kl. 18.', known)).toBe('time');
    expect(unsupportedClaim('Your appointment is on Monday.', known)).toBe('booking');
    expect(unsupportedClaim('Jeg har nu booket en tid til dig.', known)).toBe('booking');
    expect(unsupportedClaim('Ja, vi har åbent på lørdag.', ['Du er receptionist.'])).toBe('opening_hours');
    expect(unsupportedClaim('Det ved jeg ikke, og jeg har ikke vores åbningstider.', ['Du er receptionist.'])).toBeNull();
  });
  it('never blocks its own fixed phrases', () => {
    for (const l of LANGS) for (const text of Object.values(VOICE_PHRASES[l])) expect(unsupportedClaim(text, [])).toBeNull();
  });
  it('tells the caller only public, valid facts', () => {
    const rows = [
      { memory_key: 'pricing.list', value: { value: 'Vask 500 kr' }, valid_until: null },
      { memory_key: 'operations.opening_hours', value: '8-16', valid_until: '2020-01-01T00:00:00Z' },
      { memory_key: 'pricing.min_margin', value: '20 %', valid_until: null },
      { memory_key: 'profile.competitors', value: 'X', valid_until: null },
    ];
    expect(knowledgeLines(rows)).toEqual(['pricing.list: Vask 500 kr']);
  });
  it('offers a transfer only when a number is configured', () => {
    const base = { agentPrompt: 'P', knowledge: [], lang: 'da' as const, direction: 'inbound' as const };
    expect(buildSystemPrompt({ ...base, canTransfer: true })).toContain('[TRANSFER]');
    expect(buildSystemPrompt({ ...base, canTransfer: false })).not.toContain('[TRANSFER]');
    expect(parseReply('[TRANSFER]')).toEqual({ text: '', transfer: true });
    expect(parseReply('**Hej** med dig')).toEqual({ text: 'Hej med dig', transfer: false });
  });
});

describe('message taking', () => {
  const turns = [
    { speaker: 'agent', content: 'Hvad kan jeg hjælpe med?' },
    { speaker: 'lead', content: 'Jeg hedder Anne Holm og skal have malet et hus' },
    { speaker: 'lead', content: 'Ring på 20 30 40 50' },
  ];

  it('keeps the name, need and number the caller said', () => {
    const m = buildCallerMessage('```json\n{"name":"Anne Holm","need":"Vil have malet et hus.","callback_number":"20304050"}\n```', turns, '+4599999999')!;
    expect(m).toEqual({ name: 'Anne Holm', need: 'Vil have malet et hus.', callbackNumber: '+4520304050' });
    expect(messageTexts(m, 'da')).toEqual({
      summary: 'Anne Holm. Henvendelse: Vil have malet et hus. Ring tilbage på: +4520304050.',
      title: 'Telefonbesked fra Anne Holm',
      description: 'Henvendelse: Vil have malet et hus.\nRing tilbage på: +4520304050',
    });
  });
  it('drops an invented name and number and uses the caller id', () => {
    expect(buildCallerMessage('{"name":"Bo","need":"x","callback_number":"11223344"}', turns, '+4599999999'))
      .toMatchObject({ name: null, callbackNumber: '+4599999999' });
  });
  it('keeps the caller\'s own words when the model fails, and copes with a hidden number', () => {
    expect(buildCallerMessage(null, turns, 'anonymous')).toEqual({
      name: null, need: 'Jeg hedder Anne Holm og skal have malet et hus Ring på 20 30 40 50', callbackNumber: null,
    });
    expect(buildCallerMessage(null, turns.slice(0, 1), null)).toBeNull();
  });

  const fakeDb = (call: Record<string, unknown>, events: unknown[]) => {
    const rows: Record<string, unknown> = { voice_calls: call, voice_agents: { language: 'da' }, voice_call_events: events };
    const rpc = vi.fn().mockResolvedValue({ data: {}, error: null });
    return {
      rpc,
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        for (const m of ['select', 'eq', 'in']) q[m] = () => q;
        q.maybeSingle = q.order = () => Promise.resolve({ data: rows[table], error: null });
        return q;
      },
    };
  };
  const call = { id: CALL, company_id: COMPANY, agent_id: 'a', direction: 'inbound', from_number: '+4520304050', message_recorded_at: null };
  const events = turns.map((t) => ({ ...t, event_type: 'transcript' }));

  it('saves a message even when the model throws', async () => {
    const db = fakeDb(call, events);
    expect(await finishInboundCall(db, CALL, () => Promise.reject(new Error('down')))).toBe('saved');
    expect(db.rpc).toHaveBeenCalledWith('record_voice_message', expect.objectContaining({ _call_id: CALL, _create_task: true, _callback_number: '+4520304050' }));
  });
  it('creates no task when a person took the call', async () => {
    const db = fakeDb(call, [...events, { speaker: 'system', content: '', event_type: 'transfer_completed' }]);
    await finishInboundCall(db, CALL, () => Promise.resolve(null));
    expect(db.rpc.mock.calls[0][1]._create_task).toBe(false);
  });
  it('leaves outbound, saved and silent calls alone', async () => {
    const ask = vi.fn();
    expect(await finishInboundCall(fakeDb({ ...call, direction: 'outbound' }, events), CALL, ask)).toBe('not_inbound');
    expect(await finishInboundCall(fakeDb({ ...call, message_recorded_at: 'x' }, events), CALL, ask)).toBe('already_saved');
    expect(await finishInboundCall(fakeDb(call, events.slice(0, 1)), CALL, ask)).toBe('nothing_to_save');
    expect(ask).not.toHaveBeenCalled();
  });
});
