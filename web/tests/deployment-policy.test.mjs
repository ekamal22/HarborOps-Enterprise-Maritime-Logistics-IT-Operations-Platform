import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { missingAuthorization, policyProblems, repositoryProblems } from "../../deploy/check-demo-policy.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const policy = JSON.parse(read("deploy/demo-policy.json"));
const profile = read("deploy/local/compose.yaml");

test("the public demonstration is off and has no authorization", () => {
  assert.deepEqual(policyProblems(policy), []);
  assert.equal(missingAuthorization(policy.authorization).length, 8);
});

test("a demonstration cannot be enabled, funded or widened without the check failing", () => {
  for (const change of [
    { enabled: true }, { enabled: undefined }, { monthlyBudgetCeiling: 5 }, { authorization: { approval: "yes" } },
    { allowedShape: { ...policy.allowedShape, liveApi: true } },
    { allowedShape: { ...policy.allowedShape, data: "customer" } },
    { authorizationMustRecord: { ...policy.authorizationMustRecord, noPaymentMethod: undefined } },
  ]) assert.equal(policyProblems({ ...policy, ...change }).length, 1, JSON.stringify(change));
  assert.deepEqual(missingAuthorization({ ...policy.authorizationMustRecord, expiry: " " }), ["expiry"]);
});

test("hosting, publishing and non-loopback changes are detected", () => {
  for (const [file, text] of [
    [".github/workflows/site.yml", "      - uses: actions/deploy-pages@v4"],
    [".github/workflows/site.yml", "permissions:\n  packages: write"],
    ["scripts/release.sh", "docker push example/api"],
    ["scripts/release.ps1", "az webapp up"],
    ["web/package.json", '"deploy": "vercel deploy"'],
    ["scripts/show.sh", "ngrok http 5173"],
    ["infra/main.tf", ""], ["web/vercel.json", "{}"], ["CNAME", ""],
    ["compose.yaml", '    ports:\n      - "5173:80"'],
    ["compose.yaml", '    ports: ["0.0.0.0:5173:80"]'],
    ["docker-compose.yml", '    ports:\n      - "0.0.0.0:80:80"'],
    ["compose.yaml", "    ports:\n      - 8080:80"],
    ["compose.yaml", "    ports:\n      - '8080:80'"],
    ["compose.yaml", "    ports: [ 8080:80 ]"],
    ["compose.yaml", '    ports:\n    - "8080"'],
    ["compose.yaml", "    ports:\n      - target: 80\n        published: 8080"],
    ["compose.yaml", "    ports:\n      - {target: 80, published: 8080}"],
    ["compose.yaml", "    ports:\n      - target: 80\n        host_ip: 0.0.0.0\n        published: 8080"],
    ["compose.yaml", "    ports: *shared"],
    ["compose.yaml", "    network_mode: host"],
    ["tools/compose.show.yml", '    ports:\n      - "80:80"'],
    ["scripts/a.sh", "docker compose -f compose.yaml push"],
    ["scripts/a.sh", "docker buildx build -o type=registry ."],
    ["scripts/a.sh", "docker buildx build --output=type=image,push=true ."],
    ["scripts/a.sh", "docker buildx build \\\n  --push ."],
    ["release.sh", "docker push example/api"],
    ["web/publish.js", 'execSync("docker push example/web")'],
    ["web/publish.js", 'spawnSync("docker", ["push", "example/web"])'],
    ["Makefile", "publish:\n\tdocker push example/api"],
    ["web/Dockerfile", "COPY web/nginx.hosted.conf.template /etc/nginx/"],
  ]) assert.equal(repositoryProblems([file], () => text).length, 1, `${file}: ${text}`);
  for (const text of ['    ports:\n      - "127.0.0.1:5173:80"', "    ports: ['127.0.0.1:1:1', \"127.0.0.1:2:2\"]",
    "    ports:\n      - target: 80\n        host_ip: 127.0.0.1\n        published: 8080\n    user: root"])
    assert.deepEqual(repositoryProblems(["compose.yaml"], () => text), [], text);
});

test("every external base image of the deployed services is pinned by digest", () => {
  for (const file of ["docker/postgres/Dockerfile", "src/HarborOps.Api/Dockerfile",
    "src/HarborOps.Worker/Dockerfile", "web/Dockerfile"])
    for (const [, image] of read(file).matchAll(/^FROM (\S+)/gm)) {
      const pin = new RegExp(`docker-image://${image.replace(/[.\\]/g, "\\$&")}@sha256:[0-9a-f]{64}\\b`);
      assert.ok(pin.test(profile), `${file} uses ${image} without a digest`);
      assert.ok(profile.includes(`"${image}": `), `${image} has no build context override`);
    }
});

test("the example secrets are all empty or carry the prefix that the profile refuses", () => {
  const secrets = read(".env.example").split(/\r?\n/).filter((line) => /^HARBOROPS_\w*(PASSWORD|KEY)=/.test(line));
  assert.equal(secrets.length, 5);
  for (const line of secrets) assert.match(line, /=(replace-with-.*)?$/);
  const start = read("deploy/local/start.sh");
  assert.match(start, /\[Rr\]\[Ee\]\[Pp\]\[Ll\]\[Aa\]\[Cc\]\[Ee\]-\*\) refuse/);
  // An empty value is refused by the length and key size rules.
  assert.match(start, /\[ "\$\{#value\}" -ge 24 \] \|\| refuse/);
  assert.match(start, /base64 -d 2>\/dev\/null \| wc -c\)" -eq 32 \] \|\|\s+refuse/);
});
