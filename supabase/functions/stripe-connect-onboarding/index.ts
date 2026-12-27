// Starts Stripe Connect onboarding for the caller's company: creates the
// company's connected account once (company id in its metadata) and returns
// Stripe's hosted onboarding link. The account only becomes active when
// Stripe's signed account.updated event confirms it (stripe-payment-webhook).
import { withSentry } from "../_shared/sentry.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { startMerchantOnboarding } from "../_shared/stripeConnect.ts";

const headers={"content-type":"application/json","access-control-allow-origin":"*","access-control-allow-headers":"authorization,apikey,content-type"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});

Deno.serve(withSentry("stripe-connect-onboarding", async(req)=>{
  if(req.method==="OPTIONS") return new Response(null,{headers});
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  const authorization=req.headers.get("authorization");
  if(!authorization?.startsWith("Bearer ")) return json({error:"Unauthorized"},401);
  const url=Deno.env.get("SUPABASE_URL")!;
  const userDb=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
  const adminDb=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  const {data:auth}=await userDb.auth.getUser();
  if(!auth?.user) return json({error:"Unauthorized"},401);
  const {data:company}=await userDb.rpc("get_user_company_id",{_user_id:auth.user.id});
  if(!company) return json({error:"No workspace"},403);
  const key=Deno.env.get("STRIPE_SECRET_KEY");
  if(!key) return json({error:"Stripe is not configured",code:"stripe_not_configured"},503);
  const stripe=new Stripe(key,{apiVersion:"2025-08-27.basil"});
  try{
    const result=await startMerchantOnboarding(adminDb,{
      createAccount:async({companyId,email,country})=>await stripe.accounts.create({type:"standard",country,email:email??undefined,metadata:{company_id:companyId}},{idempotencyKey:`merchant:${companyId}`}),
      createAccountLink:async({account,refreshUrl,returnUrl})=>await stripe.accountLinks.create({account,refresh_url:refreshUrl,return_url:returnUrl,type:"account_onboarding"}),
    },{companyId:String(company),actor:auth.user.id,email:auth.user.email??null,appUrl:Deno.env.get("APP_URL")??"https://www.aiagencydanmark.dk"});
    return json({url:result.url});
  }catch(cause){
    const message=cause instanceof Error?cause.message:String(cause);
    if(/owner or admin/.test(message)) return json({error:"Only an owner or admin can connect payments"},403);
    console.error("stripe-connect-onboarding",cause);
    return json({error:"Onboarding could not be started"},502);
  }
}));
