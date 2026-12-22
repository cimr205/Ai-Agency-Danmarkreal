import { withSentry } from "../_shared/sentry.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { sendCriticalAlert } from "../_shared/criticalAlert.ts";
import { processPaymentEvent, type CheckoutEvent } from "./process.ts";

export { hashPaymentReference } from "./process.ts";

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});

Deno.serve(withSentry("stripe-payment-webhook", async(req)=>{
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  const signature=req.headers.get("stripe-signature");
  // Two Stripe endpoints point here: the platform's own events and the
  // events from connected accounts. Each has its own signing secret.
  const secrets=[Deno.env.get("STRIPE_PAYMENT_WEBHOOK_SECRET"),Deno.env.get("STRIPE_CONNECT_WEBHOOK_SECRET")].filter((x):x is string=>!!x);
  if(!signature||!secrets.length) return json({error:"Webhook signature unavailable"},401);
  const raw=await req.text();
  const stripeSecretKey=Deno.env.get("STRIPE_SECRET_KEY");
  if(!stripeSecretKey) return json({error:"STRIPE_SECRET_KEY not configured"},500);
  const stripe=new Stripe(stripeSecretKey,{apiVersion:"2025-08-27.basil"});
  let event:Stripe.Event;
  let verified:Stripe.Event|null=null;
  for(const secret of secrets){
    try{verified=await stripe.webhooks.constructEventAsync(raw,signature,secret);break;}catch{/* try the other endpoint's secret */}
  }
  if(!verified) return json({error:"Invalid signature"},401);
  event=verified;

  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const result=await processPaymentEvent(event as unknown as CheckoutEvent,{db,alert:sendCriticalAlert});
  return json(result.body,result.status);
}));
