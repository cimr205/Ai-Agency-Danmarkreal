import { withSentry } from "../_shared/sentry.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { checkoutRouting } from "../_shared/stripeConnect.ts";

const headers={"content-type":"application/json","access-control-allow-origin":"*","access-control-allow-headers":"authorization,apikey,content-type"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const hex=(bytes:ArrayBuffer)=>[...new Uint8Array(bytes)].map((value)=>value.toString(16).padStart(2,"0")).join("");
const hash=async(value:string)=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));

Deno.serve(withSentry("create-invoice-checkout", async(req)=>{
  if(req.method==="OPTIONS") return new Response(null,{headers});
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  const authorization=req.headers.get("authorization");
  if(!authorization?.startsWith("Bearer ")) return json({error:"Unauthorized"},401);
  const body=await req.json().catch(()=>({})) as {invoice_id?:string};
  if(!body.invoice_id) return json({error:"invoice_id is required"},400);

  const url=Deno.env.get("SUPABASE_URL")!;
  const userDb=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
  const adminDb=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  // The customer pays the company that issued the invoice, on its own
  // connected Stripe account. There is no fallback to the platform account.
  const {data:invoice,error:invoiceError}=await userDb.from("invoices").select("company_id").eq("id",body.invoice_id).maybeSingle();
  if(invoiceError) return json({error:invoiceError.message},400);
  if(!invoice) return json({error:"Invoice not found"},404);
  const route=await checkoutRouting(adminDb,invoice.company_id);
  if(!route.ok) return json({error:"Online payment needs the company's own Stripe account",code:route.reason},409);
  const token=hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const expiresAt=new Date(Date.now()+24*60*60*1000).toISOString();
  const {data:reference,error}=await userDb.rpc("create_invoice_payment_reference",{
    p_invoice_id:body.invoice_id,p_token_hash:await hash(token),p_expires_at:expiresAt,
  });
  if(error) return json({error:error.message},error.code==="P0002"?404:400);

  const record=reference as {reference_id:string;invoice_number:string;amount:number;company_id:string;invoice_id:string};
  const stripeSecretKey=Deno.env.get("STRIPE_SECRET_KEY");
  if(!stripeSecretKey) return json({error:"STRIPE_SECRET_KEY not configured"},500);
  const stripe=new Stripe(stripeSecretKey,{apiVersion:"2025-08-27.basil"});
  const appUrl=(Deno.env.get("APP_URL")??"https://www.aiagencydanmark.dk").replace(/\/$/,"");
  try{
    const session=await stripe.checkout.sessions.create({
      mode:"payment",
      line_items:[{price_data:{currency:"dkk",unit_amount:Math.round(Number(record.amount)*100),product_data:{name:`Invoice ${record.invoice_number}`}},quantity:1}],
      success_url:`${appUrl}/en/app/finance/invoices?payment=success`,
      cancel_url:`${appUrl}/en/app/finance/invoices?payment=cancelled`,
      metadata:{invoice_payment_reference:token,company_id:record.company_id},
      payment_intent_data:{metadata:{invoice_payment_reference:token}},
      expires_at:Math.floor(Date.now()/1000)+24*60*60,
    },{stripeAccount:route.account,idempotencyKey:`invoice-checkout:${record.reference_id}`});
    const {error:attachError}=await adminDb.rpc("attach_invoice_checkout_session",{
      p_reference_id:record.reference_id,p_company_id:record.company_id,p_session_id:session.id,
    });
    if(attachError) throw attachError;
    // Only one link per invoice may be payable. Looked up after attaching, so of
    // two concurrent requests at least one sees the other.
    const {data:others,error:othersError}=await adminDb.from("invoice_payment_references").select("stripe_checkout_session_id")
      .eq("invoice_id",record.invoice_id).eq("company_id",record.company_id).neq("id",record.reference_id).is("consumed_at",null)
      .gt("expires_at",new Date().toISOString()).not("stripe_checkout_session_id","is",null);
    if(othersError) throw othersError;
    // The sales engine keeps its link on the journey, as "account:session".
    const {data:journeys,error:journeyError}=await adminDb.from("sales_journeys").select("needs")
      .eq("invoice_id",record.invoice_id).eq("company_id",record.company_id);
    if(journeyError) throw journeyError;
    const journeyIds=(journeys??[]).map((j)=>String((j.needs as Record<string,{value?:string}>)?.payment_ref?.value??"").split(":"))
      .filter(([account,id])=>account===route.account&&id).map(([,id])=>id);
    // A link that was paid and booked (and perhaps later reversed) collects nothing more.
    const {data:booked,error:bookedError}=await adminDb.from("payments").select("idempotency_key")
      .eq("company_id",record.company_id).eq("invoice_id",record.invoice_id)
      .in("idempotency_key",journeyIds.map((id)=>`${route.account}:${id}`));
    if(bookedError) throw bookedError;
    const bookedIds=new Set((booked??[]).map((p)=>String(p.idempotency_key).split(":")[1]));
    for(const id of [...(others??[]).map((o)=>o.stripe_checkout_session_id as string),...journeyIds.filter((id)=>!bookedIds.has(id))]){
      try{ await stripe.checkout.sessions.expire(id,{},{stripeAccount:route.account}); }
      catch(cause){
        // Already expired is fine. Anything else may still collect money: hand out no second link.
        const state=await stripe.checkout.sessions.retrieve(id,{},{stripeAccount:route.account});
        // A paid or completed older link means money may be on its way.
        if(state.status!=="expired"){
          await stripe.checkout.sessions.expire(session.id,{},{stripeAccount:route.account});
          throw cause;
        }
      }
    }
    return json({checkout_url:session.url,expires_at:expiresAt});
  }catch(cause){
    console.error("create-invoice-checkout",cause);
    return json({error:"Checkout session could not be created"},502);
  }
}));
