/** Snippet the customer pastes on their site. It posts to the public endpoint; no secret is in it. */
export function embedSnippet(functionsUrl: string, publicKey: string) {
  return `<form id="aad-form">
  <input name="name" required placeholder="Navn">
  <input name="email" type="email" required placeholder="Email">
  <input name="phone" placeholder="Telefon">
  <textarea name="message" placeholder="Besked"></textarea>
  <input name="website" style="display:none" tabindex="-1" autocomplete="off">
  <label><input name="consent" type="checkbox" required> Ja, I må kontakte mig om min henvendelse.</label>
  <button>Send</button>
</form>
<script>
(function(){var f=document.getElementById("aad-form"),t=Date.now();
f.addEventListener("submit",function(e){e.preventDefault();var d=new FormData(f);
fetch("${functionsUrl}/inbound-form",{method:"POST",headers:{"content-type":"application/json"},
body:JSON.stringify({form:"${publicKey}",submission_id:"s_"+(crypto.randomUUID?crypto.randomUUID():String(Math.random()).slice(2)),
fields:{name:d.get("name"),email:d.get("email"),phone:d.get("phone"),message:d.get("message"),page:location.href,utm:["source","medium","campaign","term","content"].reduce(function(u,k){var v=new URLSearchParams(location.search).get("utm_"+k);if(v)u[k]=v;return u;},{})},
consent:{contact:d.get("consent")==="on"},website:d.get("website"),elapsed_ms:Date.now()-t})})
.then(function(r){f.innerHTML=r.ok?"Tak, vi vender tilbage.":"Noget gik galt. Prøv igen.";});});})();
</script>`;
}
