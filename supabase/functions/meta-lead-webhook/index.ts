import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { decryptMetaToken } from "../_shared/metaToken.ts";
import { verifyMetaSignature } from "../_shared/providerSignatures.ts";
import { sendCommentReplies } from "../_shared/commentReply.ts";
import { pageForAccount } from "../_shared/metaPage.ts";
import { sendDueFollowups } from "../_shared/speedToLead.ts";
import { followupSenders } from "../_shared/speedToLeadSenders.ts";
import { commentIntent, parseCommentWebhook, parseMessagingWebhook } from "../_shared/socialComments.ts";
import { deliveryStatus, processMetaLeadPayload, type MetaLead, type MetaLeadPayload } from "./process.ts";

const json = (body:unknown,status=200) => new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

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
  // Answer the new leads now; the scheduled drain picks up anything left.
  if(outcomes.some((o)=>o.status==="processed")){
    const replies=sendDueFollowups(db,followupSenders(db)).catch((e)=>console.error("lead followup failed",(e as Error).message));
    if(typeof EdgeRuntime!=="undefined") EdgeRuntime.waitUntil(replies); else await replies;
  }
  // Comments on posts (Page feed, Instagram comments) become leads when they
  // ask for an offer. Each comment is stored once, so a redelivery is safe.
  const comments=parseCommentWebhook(payload);
  let commentFailed=false;
  for(const c of comments){
    const keywords:string[]=[];
    const {data:campaign}=await db.from("social_comment_campaigns").select("keywords").eq("platform",c.platform).eq("post_id",c.postId??"").eq("active",true).maybeSingle();
    if(campaign?.keywords) keywords.push(...campaign.keywords);
    const {data:ingested,error}=await db.rpc("ingest_social_comment",{_event:c,_intent:commentIntent(c.text,keywords)});
    if(error){commentFailed=true;console.error("comment ingest failed",error.message);}
    // Only a newly stored lead is answered; a redelivery comes back as duplicate.
    // Generic words like "pris" make a lead, but only the approved keyword sends a reply.
    else if(ingested?.outcome==="lead"&&keywords.some((k)=>c.text.toLowerCase().includes(k.toLowerCase()))){
      const version=Deno.env.get("META_GRAPH_VERSION")??"v26.0";
      const reply=sendCommentReplies(db,ingested,c,async(companyId,platform,accountId)=>pageForAccount(db,companyId,platform,accountId,version),version)
        .catch((e)=>console.error("comment reply failed",(e as Error).message));
      if(typeof EdgeRuntime!=="undefined") EdgeRuntime.waitUntil(reply); else await reply;
    }
  }
  // Direct messages join the customer's journey; each message id is stored once.
  const messages=parseMessagingWebhook(payload);
  for(const m of messages){
    const {error}=await db.rpc("record_social_message",{_message:{...m,direction:"inbound"}});
    if(error){commentFailed=true;console.error("message ingest failed",error.message);}
  }
  // Failed or still-running leads answer non-2xx so Meta redelivers; leads
  // already processed in this delivery come back as duplicates next time.
  return json({received:true,outcomes,comments:comments.length,messages:messages.length},commentFailed?500:deliveryStatus(outcomes));
}));
