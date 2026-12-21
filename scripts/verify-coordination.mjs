// Read only the deployment status. No device credentials or test records.
const project = process.env.ALGOBATCH_SUPABASE_PROJECT
const key = process.env.ALGOBATCH_PUBLISHABLE_KEY
if (!project || !/^[a-z0-9]+$/.test(project) || !key?.startsWith("sb_publishable_")) {
  throw Error("Configure ALGOBATCH_SUPABASE_PROJECT and ALGOBATCH_PUBLISHABLE_KEY for the target project.")
}

const url = `https://${project}.supabase.co/rest/v1/rpc/build_coordination_ready`
const response = await fetch(url, {
  headers: { apikey: key }, redirect: "error", signal: AbortSignal.timeout(8000),
})
if (!response.ok || await response.json() !== true) {
  throw Error(`Coordination unavailable for ${project} (HTTP ${response.status}). Check migrations, grants and the Data API schema cache.`)
}
console.log(`Coordination ready for ${project}.`)
