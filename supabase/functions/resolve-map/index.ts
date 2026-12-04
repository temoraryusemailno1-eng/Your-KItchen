// OPTIONAL free helper: expands short Google Maps links (maps.app.goo.gl) so the app can read the pin.
// Deploy: supabase functions deploy resolve-map --no-verify-jwt   (or paste it in Dashboard > Edge Functions)
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { url } = await req.json();
    if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl|g\.co)\//i.test(url || "")) return new Response(JSON.stringify({ error: "not a short map link" }), { status: 400, headers: cors });
    const r = await fetch(url, { redirect: "follow" });
    return new Response(JSON.stringify({ url: r.url }), { headers: { ...cors, "content-type": "application/json" } });
  } catch (e) { return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: cors }); }
});
