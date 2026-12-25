// Refuses every database that is not the freshly initialised, labelled M24 verification stack.
// The decision is a pure function over gathered facts, so each refusal has its own unit test.
export const MARKER = "harborops-m24-disposable";
export const LABEL = "harborops.m24";
export const PROJECT_PATTERN = /^ho-m24(-[a-z0-9]{1,12})?$/;

const loopback = url => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  } catch { return false; }
};

export function guardProblems(facts) {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(message); };
  need(facts.optIn === "1", "HARBOROPS_M24_ALLOW_DISPOSABLE_LOAD=1 is not set");
  need(PROJECT_PATTERN.test(facts.project ?? ""), "the Compose project is not an ho-m24 verification project");
  need(loopback(facts.baseUrl), "the web address is not a loopback address");
  for (const name of ["database", "api"]) {
    const container = facts[name] ?? {};
    need(container.project === facts.project, `the ${name} container does not belong to the project`);
    need(container.label === "disposable", `the ${name} container is not labelled disposable`);
  }
  need(facts.volume?.project === facts.project && facts.volume?.label === "disposable",
    "the database volume is not a labelled volume of the project");
  need(facts.api?.databaseHost === "postgres" && facts.api?.databaseName === "harborops",
    "the API is not connected to the database of the project");
  need(facts.publishedByProject === true, "the web address is not published by the project");
  need(facts.marker === MARKER, "the database has no disposable marker");
  need(Array.isArray(facts.loads) && facts.loads.length === 0, "a dataset load was already started in this database");
  need(facts.organizations === 0 && facts.users === 0 && facts.shipments === 0, "the database already holds records");
  return problems;
}

export function assertDisposable(facts) {
  const problems = guardProblems(facts);
  if (problems.length) throw new Error("Refusing to load the demonstration dataset: " + problems.join("; "));
}
