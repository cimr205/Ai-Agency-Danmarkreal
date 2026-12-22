import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { decryptMetaToken } from "../_shared/metaToken.ts";
import { verifyMetaSignature } from "../_shared/providerSignatures.ts";
import { deliveryStatus, processMetaLeadPayload, type MetaLead, type MetaLeadPayload } from "./process.ts";

const json = (body:unknown,status=200) => new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});

Deno.serve(withSentry("meta-lead-webhook", async (req) => {
  const url=new URL(req.url);
  if(req.method==="GET"){
    if(url.searchParams.get("hub.mode")==="subscribe" && url.searchParams.get("hub.verify_token")===Deno.env.get("META_WEBHOOK_VERIFY_TOKEN"))
      return new Response(url.searchParams.get("hub.challenge")??"",{status:200});
    return new Response("Forbidden",{status:403});
  }
  if(req.method!=="POST") return new Response("Method not allowed",{status:405});
  const raw=await req.text();
  const secret=Deno.env.get("META_APP_SECRET");
  if(!secret) return new Response("META_APP_SECRET not configured",{status:500});
  const supplied=req.headers.get("x-hub-signature-256")??"";
  if(!await verifyMetaSignature(raw,supplied,secret)) return new Response("Invalid signature",{status:401});
  const payload=JSON.parse(raw) as MetaLeadPayload;
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const outcomes=await processMetaLeadPayload(payload,{db,fetchLead:async(leadId,connection)=>{
    const token=await decryptMetaToken(connection.access_token_ciphertext,connection.token_iv);
    const response=await fetch(`https://graph.facebook.com/${Deno.env.get("META_GRAPH_VERSION")??"v26.0"}/${encodeURIComponent(leadId)}?fields=id,created_time,field_data,campaign_id,adset_id,ad_id,form_id`,{headers:{authorization:`Bearer ${token}`}});
    const lead=await response.json(); if(!response.ok||lead.error) throw new Error(lead.error?.message??`Meta HTTP ${response.status}`);
    return lead as MetaLead;
  }});
  // Failed or still-running leads answer non-2xx so Meta redelivers; leads
  // already processed in this delivery come back as duplicates next time.
  return json({received:true,outcomes},deliveryStatus(outcomes));
}));
