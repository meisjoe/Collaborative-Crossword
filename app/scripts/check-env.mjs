// Before a web build for the internet (Cloudflare): the app needs the address
// and public key of a hosted Supabase project. Without them the site would
// build but every sign-in would fail, so stop here with a clear message.
// (Set them as build variables in Cloudflare: Settings > Build > Variables.)
const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? "";
const problems = [];
if (!url) problems.push("EXPO_PUBLIC_SUPABASE_URL is not set");
else if (!/^https:\/\//.test(url) || /localhost|127\.0\.0\.1|192\.168\.|10\.\d+\.\d+\.\d+/.test(url))
  problems.push(`EXPO_PUBLIC_SUPABASE_URL (${url}) must be a hosted https address like https://xxxx.supabase.co, not this computer`);
if (!key) problems.push("EXPO_PUBLIC_SUPABASE_KEY is not set");
if (problems.length) {
  console.error("\nCan't build the web app for the internet:\n  - " + problems.join("\n  - ") + "\n");
  process.exit(1);
}
console.log(`Building for ${url}`);
