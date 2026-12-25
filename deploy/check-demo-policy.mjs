// Checks that the optional public demonstration (D-007) is off: the policy file is disabled, and no
// repository file contains hosting configuration, a known publishing command or a port opened
// beyond loopback. Every script, workflow, Makefile, Dockerfile and Compose file is searched. The
// search recognises the commands and port forms listed here; it cannot recognise one that a script
// assembles at run time or that uses a tool not listed.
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
  [/docker\/login-action|\b(docker|podman|buildah|crane|skopeo)(\.exe)?\b[^\n;|&#]*\s(push|login)\b|\s--push\b|\bpush[:=]\s*["']?true|type=registry|\bskopeo\s+copy\b/, "pushes an image"],
  [/^\s*(pages|packages|deployments|id-token):\s*write/m, "grants a publishing permission"],
  [/\b(vercel|netlify|wrangler|flyctl|railway|heroku|firebase)\s+(deploy|up|publish|create|push)\b/, "deploys to a host"],
  [/\b(az\s+(login|webapp|containerapp|group)|aws\s+(s3|ecs|ecr|lambda|cloudformation)|gcloud\s+(run|app|auth))\b/, "uses a cloud account"],
  [/\b(ngrok|cloudflared|localtunnel|tailscale\s+funnel)\b/, "opens a public tunnel"],
];

const executable = /\.(ya?ml|json|sh|bash|ps1|psm1|cmd|bat|py|[cm]?[jt]s|mk)$|(^|\/)([^/]*Dockerfile[^/]*|Makefile|GNUmakefile|Justfile|Taskfile[^/]*)$|(^|\/)[^/.]+$/i;
const compose = /(^|\/)[^/]*compose[^/]*\.ya?ml$/i;
// Files that name these commands in order to refuse them or to test that they are refused.
const own = ["deploy/check-demo-policy.mjs", "web/tests/deployment-policy.test.mjs"];

const loopback = (mapping) => /^(127\.0\.0\.1|\[::1\]):/.test(mapping);
const unquoted = (text) => text.trim().replace(/^(["'])(.*)\1$/, "$2");

// Published ports of a Compose file that are not bound to loopback. Understands the short and long
// forms in block and flow style. Anything else under "ports" is reported, not skipped.
export function openPorts(text) {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/(^|\s)#.*$/, "").trimEnd()).filter(Boolean);
  const open = [];
  const long = (fields) => {
    const value = (key) => unquoted(fields.match(new RegExp(`(?:^|[\\s,{])${key}:\\s*([^\\s,}]+)`))?.[1] ?? "");
    if (!loopback(`${value("host_ip")}:`)) open.push(`${value("published") || "a random port"} for ${value("target")}`);
  };
  const entry = (item) => {
    if (/^\{.*\}$/.test(item) || /^[a-z_]+:(\s|$)/.test(item)) long(item);
    else if (!loopback(unquoted(item))) open.push(unquoted(item));
  };
  for (let index = 0; index < lines.length; index++) {
    if (/^\s*network_mode:\s*["']?host\b/.test(lines[index])) open.push("the host network");
    const ports = lines[index].match(/^(\s*)(?:-\s+)?(["']?)ports\2:\s*(.*)$/);
    const inline = !ports && lines[index].match(/[{,]\s*["']?ports["']?:\s*(\[[^\]]*\]|[^,}]*)/);
    if (!ports && !inline) continue;
    let value = (ports ? ports[3] : inline[1]).trim().replace(/^!\w+\s*/, "");
    if (value.startsWith("[")) {
      while (!value.includes("]") && index + 1 < lines.length) value += ` ${lines[++index].trim()}`;
      for (const item of value.slice(1, value.lastIndexOf("]")).match(/\{[^}]*\}|"[^"]*"|'[^']*'|[^\s,][^,]*/g) ?? []) entry(item.trim());
    } else if (value && value !== "null") open.push(value);
    else if (ports) {
      let item = "";
      while (index + 1 < lines.length) {
        const next = lines[index + 1], indent = next.search(/\S/);
        if (indent < ports[1].length || (indent === ports[1].length && !/^\s*-/.test(next))) break;
        index++;
        if (/^\s*-/.test(next)) { if (item) entry(item); item = next.trim().slice(1).trim(); }
        else item += ` ${next.trim()}`;
      }
      if (item) entry(item);
    }
  }
  return open;
}

export function repositoryProblems(files, read) {
  const problems = [];
  for (const file of files) {
    if (hostingFile.test(basename(file)) || infrastructure.test(file))
      problems.push(`${file} is hosting configuration`);
    if (own.includes(file) || !executable.test(file)) continue;
    // Continued lines are joined, and argument lists such as ["push", "image"] read as a command.
    const text = read(file).replace(/[\\`]\r?\n\s*/g, " ");
    const commands = `${text}\n${text.replace(/["'\[\](),]+/g, " ")}`;
    for (const [pattern, effect] of publishing)
      if (pattern.test(commands)) problems.push(`${file} ${effect}`);
    if (/Dockerfile/.test(file) || compose.test(file)) {
      if (/nginx\.hosted\.conf|HARBOROPS_PUBLIC_HOST/.test(text)) problems.push(`${file} uses the hosted web configuration`);
    }
    if (compose.test(file))
      for (const mapping of openPorts(text)) problems.push(`${file} publishes ${mapping} beyond loopback`);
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
  else console.log(`demonstration policy: off; ${files.length} repository files searched, no hosting configuration, known publishing command or open port found`);
}
