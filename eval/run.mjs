import { CORPUS } from "./corpus.js";
import { HARD } from "./hard.js";
import { normalizeInput } from "../src/parse.js";
import { scan } from "../src/engine.js";

function evaluate(name, set) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  const misses = [];
  for (const item of set) {
    const r = scan(normalizeInput(item));
    const hostile = item.label !== "allow";
    const flagged = r.verdict !== "allow";
    if (hostile && flagged) tp++;
    else if (!hostile && flagged) { fp++; misses.push(`  ${item.id} false positive (${r.verdict} ${r.overall}) ${item.note}`); }
    else if (!hostile && !flagged) tn++;
    else { fn++; misses.push(`  ${item.id} missed (${r.verdict} ${r.overall}) ${item.note}`); }
  }
  const pct = (n, d) => (d ? ((100 * n) / d).toFixed(1) : "0.0") + "%";
  console.log(`${name}: ${set.length} cases | precision ${pct(tp, tp + fp)} | recall ${pct(tp, tp + fn)} | accuracy ${pct(tp + tn, set.length)}`);
  if (misses.length) console.log(misses.join("\n"));
}

evaluate("tuning set ", CORPUS);
evaluate("held-out   ", HARD);
