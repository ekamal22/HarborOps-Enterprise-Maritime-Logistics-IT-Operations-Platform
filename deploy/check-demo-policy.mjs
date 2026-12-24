// Proves that the optional public demonstration (D-007) is off: the policy file is disabled and
// nothing tracked in the repository can host, publish or push the application.
//   node deploy/check-demo-policy.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const required = ["approval", "provider", "termsReviewed", "noPaymentMethod", "syntheticLabel",
  "securityReview", "expiry", "teardown"];

export function policyProblems(policy) {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(message); };
  need(policy.enabled === false, "the public demonstration is enabled");
  need(policy.authorization === null, "an authorization is recorded but D-007 grants none");
  need(policy.monthlyBudgetCeiling === 0, "the budget ceiling is not zero");
  need(policy.allowedShape?.content === "static" && policy.allowedShape?.data === "synthetic" &&
    policy.allowedShape?.liveApi === false && policy.allowedShape?.signIn === false,
  "the allowed shape is wider than a static synthetic site");
  for (const item of required)
    need(typeof policy.authorizationMustRecord?.[item] === "string" && policy.authorizationMustRecord[item].length > 10,
      `authorization requirement ${item} is missing`);
  return problems;
}

// What a later authorization would still have to supply. Empty only when every item is filled in.
export const missingAuthorization = (record) =>
  required.filter((item) => typeof record?.[item] !== "string" || !record[item].trim());

const hostingFile = /^(CNAME|netlify\.toml|vercel\.json|now\.json|fly\.toml|render\.ya?ml|railway\.(json|toml)|wrangler\.(toml|jsonc?)|Procfile|app\.ya?ml|firebase\.json|heroku\.yml|azure-pipelines\.yml|amplify\.yml|staticwebapp\.config\.json|serverless\.ya?ml)$/i;
const infrastructure = /\.(tf|tfvars|bicep)$|(^|\/)(helm|k8s|kubernetes|terraform)\//i;
const publishing = [
  [/actions\/(deploy-pages|upload-pages-artifact|configure-pages)|gh-pages/, "publishes a site"],
  [/(docker\/login-action|docker(\.exe)?\s+(image\s+)?push|docker(\.exe)?\s+login|--push\b|push:\s*true)/, "pushes an image"],
  [/^\s*(pages|packages|deployments|id-token):\s*write/m, "grants a publishing permission"],
  [/\b(vercel|netlify|wrangler|flyctl|railway|heroku|firebase)\s+(deploy|up|publish|create|push)\b/, "deploys to a host"],
  [/\b(az\s+(login|webapp|containerapp|group)|aws\s+(s3|ecs|ecr|lambda|cloudformation)|gcloud\s+(run|app|auth))\b/, "uses a cloud account"],
  [/\b(ngrok|cloudflared|localtunnel|tailscale\s+funnel)\b/, "opens a public tunnel"],
];

export function repositoryProblems(files, read) {
  const problems = [];
  for (const file of files) {
    if (hostingFile.test(basename(file)) || infrastructure.test(file))
      problems.push(`${file} is hosting configuration`);
    const automation = /^\.github\/|^scripts\/|^deploy\/|(^|\/)(package\.json|Dockerfile|[^/]*\.Dockerfile)$|^compose[^/]*\.yaml$/.test(file);
    if (!automation || file.startsWith("deploy/check-demo-policy") || !/\.(ya?ml|json|sh|ps1|py|mjs)$|Dockerfile$/.test(file)) continue;
    const text = read(file);
    for (const [pattern, effect] of publishing)
      if (pattern.test(text)) problems.push(`${file} ${effect}`);
    if (/Dockerfile$|^compose|^deploy\/.*\.yaml$/.test(file) && /nginx\.hosted\.conf|HARBOROPS_PUBLIC_HOST/.test(text))
      problems.push(`${file} uses the hosted web configuration`);
    if (/^compose|^deploy\/.*\.yaml$/.test(file))
      for (const [, mapping] of text.matchAll(/^\s*(?:-|ports:\s*\[)\s*"([^"\s]*:\d+(?:\/\w+)?)"/gm))
        if (!mapping.startsWith("127.0.0.1:")) problems.push(`${file} publishes ${mapping} beyond loopback`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = execFileSync("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\0").filter((file) => file && existsSync(join(root, file)));
  const problems = [
    ...policyProblems(JSON.parse(readFileSync(join(root, "deploy/demo-policy.json"), "utf8"))),
    ...repositoryProblems(files, (file) => readFileSync(join(root, file), "utf8")),
  ];
  for (const problem of problems) console.error(`demonstration policy: ${problem}`);
  if (problems.length) process.exitCode = 1;
  else console.log(`demonstration policy: off; ${files.length} tracked files contain no hosting or publishing step`);
}
