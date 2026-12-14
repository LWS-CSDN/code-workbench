const fs = require('node:fs');

// Match only the known UI fragments in the pinned source. Reject upstream drift.
module.exports = (file, replacements) => {
  const input = fs.readFileSync(file, 'utf8');
  let output = input;
  for (const [before, after] of replacements) {
    if (output.includes(after)) continue;
    if (!output.includes(before)) throw new Error(`Missing UI fragment in ${file}: ${before}`);
    output = output.replaceAll(before, () => after);
  }
  if (output !== input) fs.writeFileSync(file, output);
};
