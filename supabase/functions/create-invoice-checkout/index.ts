import { withSentry } from "../_shared/sentry.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { checkoutRouting, minorUnits } from "../_shared/stripeConnect.ts";
import { closeStripeSession, drainCheckoutClosures, ensureCheckout } from "../_shared/invoiceCheckout.ts";

const headers={"content-type":"application/json","access-control-allow-origin":"*","access-control-allow-headers":"authorization,apikey,content-type"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const hex=(bytes:ArrayBuffer)=>[...new Uint8Array(bytes)].map((value)=>value.toString(16).padStart(2,"0")).join("");
const hash=async(value:string)=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));

Deno.serve(withSentry("create-invoice-checkout", async(req)=>{
  if(req.method==="OPTIONS") return new Response(null,{headers});
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  const authorization=req.headers.get("authorization");
  if(!authorization?.startsWith("Bearer ")) return json({error:"Unauthorized"},401);
  const body=await req.json().catch(()=>({})) as {invoice_id?:string;action?:string};
  if(!body.invoice_id) return json({error:"invoice_id is required"},400);

  const url=Deno.env.get("SUPABASE_URL")!;
  const userDb=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
  const adminDb=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  // The customer pays the company that issued the invoice, on its own
  // connected Stripe account. There is no fallback to the platform account.
  const {data:invoice,error:invoiceError}=await userDb.from("invoices").select("company_id,currency").eq("id",body.invoice_id).maybeSingle();
  if(invoiceError) return json({error:invoiceError.message},400);
  if(!invoice) return json({error:"Invoice not found"},404);
  const stripeSecretKey=Deno.env.get("STRIPE_SECRET_KEY");
  const close=(account:string,session:string)=>closeStripeSession(fetch,stripeSecretKey!,account,session);
  // Called right after the app registers a payment or cancels: close the link
  // now instead of waiting for the scheduler.
  if(body.action==="close"){
    if(!stripeSecretKey) return json({claimed:0,closed:0,failed:0});
    try{ return json(await drainCheckoutClosures(adminDb,{close},{invoiceId:body.invoice_id})); }
    catch(cause){ console.error("create-invoice-checkout close",cause); return json({error:"Payment link could not be closed yet"},502); }
  }
  const route=await checkoutRouting(adminDb,invoice.company_id);
  if(!route.ok) return json({error:"Online payment needs the company's own Stripe account",code:route.reason},409);
  if(!stripeSecretKey) return json({error:"STRIPE_SECRET_KEY not configured"},500);
  const stripe=new Stripe(stripeSecretKey,{apiVersion:"2025-08-27.basil"});
  const appUrl=(Deno.env.get("APP_URL")??"https://www.aiagencydanmark.dk").replace(/\/$/,"");
  try{
    const link=await ensureCheckout(adminDb,{
      close,
      // The payment reference is what the webhook resolves the money through;
      // it is made only when a new session is, and checks the caller's company.
      create:async(account,s)=>{
        const token=hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
        const {data:reference,error}=await userDb.rpc("create_invoice_payment_reference",{
          p_invoice_id:body.invoice_id,p_token_hash:await hash(token),p_expires_at:new Date(Date.now()+24*60*60*1000).toISOString(),
        });
        if(error) throw new Error(error.message);
        const record=reference as {reference_id:string;invoice_number:string;company_id:string};
        const session=await stripe.checkout.sessions.create({
          mode:"payment",
          line_items:[{price_data:{currency:invoice.currency.toLowerCase(),unit_amount:minorUnits(s.amount,invoice.currency),product_data:{name:`Invoice ${record.invoice_number}`}},quantity:1}],
          success_url:`${appUrl}/en/app/finance/invoices?payment=success`,
          cancel_url:`${appUrl}/en/app/finance/invoices?payment=cancelled`,
          metadata:{invoice_payment_reference:token,company_id:record.company_id},
          payment_intent_data:{metadata:{invoice_payment_reference:token}},
          expires_at:s.expiresAt,
        },{stripeAccount:account,idempotencyKey:s.idempotencyKey});
        const {error:attachError}=await adminDb.rpc("attach_invoice_checkout_session",{
          p_reference_id:record.reference_id,p_company_id:record.company_id,p_session_id:session.id,
        });
        if(attachError) throw attachError;
        return {id:session.id,url:session.url!};
      },
    },{companyId:invoice.company_id,invoiceId:body.invoice_id,origin:"app",account:route.account,currency:invoice.currency});
    return json({checkout_url:link.url,expires_at:link.expiresAt});
  }catch(cause){
    console.error("create-invoice-checkout",cause);
    return json({error:"Checkout session could not be created"},502);
  }
}));
