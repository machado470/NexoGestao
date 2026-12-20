// Pré-carregar somente na API compilada do ensaio local. Nenhum argumento ou resultado é gravado.
const { appendFileSync } = require("node:fs");
const session = require(process.cwd() + "/dist/auth/persisted-session.js");
const original = session.validatePersistedSession;
let samples = "";
session.validatePersistedSession = async function (...args) {
  const start = performance.now();
  try {
    return await original.apply(this, args);
  } finally {
    samples += Date.now() + " " + (performance.now() - start).toFixed(3) + "\n";
  }
};
function flush() {
  if (samples) appendFileSync(process.env.METRICS + ".sessions", samples);
  samples = "";
}
setInterval(flush, 1000).unref();
process.on("exit", flush);
