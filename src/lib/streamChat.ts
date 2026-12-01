import { supabase } from "@/integrations/supabase/client";
import { t3 } from '@/lib/inlineI18n';

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatMsg = { role: "user" | "assistant"; content: string | ChatContentPart[] };

const SMART_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/smart-assistant`;

export async function streamChat({
  messages,
  onDelta,
  onDone,
  pageContext,
  pageSnapshot,
}: {
  messages: ChatMsg[];
  onDelta: (deltaText: string) => void;
  onDone: () => void;
  pageContext?: string;
  pageSnapshot?: string;
}) {
  // Use the user's session token so the edge function can authenticate and execute tools
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  const resp = await fetch(SMART_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    },
    body: JSON.stringify({ messages, pageContext, pageSnapshot }),
  });

  if (!resp.ok) {
    const errBody: { error?: string } = await resp.json().catch(() => ({}));
    // Hide the provider's own wording (the backend prefixes it), but keep our
    // messages: "monthly AI limit reached" is also a 500, and telling that
    // customer to try again later would be wrong.
    if (!errBody.error || errBody.error.startsWith("AI-fejl / AI error:")) {
      throw new Error(t3(
        "AI-assistenten er midlertidigt ikke tilgængelig. Prøv igen senere.",
        "The AI assistant is temporarily unavailable. Try again later.",
        "Der KI-Assistent ist vorübergehend nicht verfügbar. Versuche es später erneut.",
      ));
    }
    throw new Error(errBody.error);
  }

  if (!resp.body) throw new Error(t3("Intet svar fra serveren", "No response from the server", "Keine Antwort vom Server"));

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let textBuffer = "";
  let streamDone = false;

  while (!streamDone) {
    const { done, value } = await reader.read();
    if (done) break;
    textBuffer += decoder.decode(value, { stream: true });

    let newlineIndex: number;
    while ((newlineIndex = textBuffer.indexOf("\n")) !== -1) {
      let line = textBuffer.slice(0, newlineIndex);
      textBuffer = textBuffer.slice(newlineIndex + 1);

      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.startsWith(":") || line.trim() === "") continue;
      if (!line.startsWith("data: ")) continue;

      const jsonStr = line.slice(6).trim();
      if (jsonStr === "[DONE]") { streamDone = true; break; }

      try {
        const parsed = JSON.parse(jsonStr);
        const content = parsed.choices?.[0]?.delta?.content as string | undefined;
        if (content) onDelta(content);
      } catch {
        textBuffer = line + "\n" + textBuffer;
        break;
      }
    }
  }

  if (textBuffer.trim()) {
    for (let raw of textBuffer.split("\n")) {
      if (!raw) continue;
      if (raw.endsWith("\r")) raw = raw.slice(0, -1);
      if (raw.startsWith(":") || raw.trim() === "") continue;
      if (!raw.startsWith("data: ")) continue;
      const jsonStr = raw.slice(6).trim();
      if (jsonStr === "[DONE]") continue;
      try {
        const parsed = JSON.parse(jsonStr);
        const content = parsed.choices?.[0]?.delta?.content as string | undefined;
        if (content) onDelta(content);
      } catch { /* ignore */ }
    }
  }

  onDone();
}
